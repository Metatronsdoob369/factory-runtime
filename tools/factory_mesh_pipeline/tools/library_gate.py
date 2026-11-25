#!/usr/bin/env python3
"""
nodrone_library_gate.py  -  the door into the part library.

Nothing lands in the library unless it passes. Put exports (asset + sidecar)
in a staging folder; the gate validates each part and either publishes it to
  library/<PartId>/<version>/   (immutable; index.json updated)
or moves it to
  quarantine/<PartId>__<timestamp>/   (with the report explaining why)

Runs with plain Python 3.9+, no dependencies. Calls Blender + your existing
nodrone_part_validator.py for the geometry checks.

  # one pass over staging (CI / end of post-pass)
  python nodrone_library_gate.py --staging staging --library library \
      --blender /opt/blender/blender --validator nodrone_part_validator.py

  # keep watching staging on the server
  python nodrone_library_gate.py ... --watch 5

  # from your post-pass script:
  from nodrone_library_gate import Gate
  ok = Gate(library="library", blender=..., validator=...).process_part("staging/SM_RearWing.part.json")

Validator command: the gate only trusts the validator's EXIT CODE (0 = pass).
Adjust --validator-args to match your validator's CLI once; placeholders are
{asset} {contract} {report} {dir} {contracts_dir}.
"""
import argparse, datetime, hashlib, json, os, re, shutil, subprocess, sys, time

ASSET_EXTS = (".glb", ".fbx", ".blend")
SEMVER = re.compile(r"^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$")
ID_RE = re.compile(r"^(SM|SK)_[A-Za-z0-9]+(_[A-Za-z0-9]+)*$")

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def contract_hash(doc):
    """Hash of the sidecar content, ignoring volatile provenance (timestamps etc)."""
    d = {k: v for k, v in doc.items() if k != "source"}
    return hashlib.sha256(json.dumps(d, sort_keys=True).encode()).hexdigest()

def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")

def write_json(path, doc):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(doc, f, indent=2)
    os.replace(tmp, path)

def stable(path, wait=1.0):
    """True if the file stopped growing (avoid grabbing half-written exports)."""
    try:
        a = os.path.getsize(path); time.sleep(wait); return a == os.path.getsize(path)
    except OSError:
        return False

class Gate:
    def __init__(self, library, quarantine=None, blender=None, validator=None,
                 validator_args="--parts {asset} --report {report}",
                 contracts_only_args="--contracts-only {contract} --report {report}",
                 allow_overwrite=False, dry_run=False, timeout=900, log=print):
        self.library = os.path.abspath(library)
        self.quarantine = os.path.abspath(quarantine or os.path.join(os.path.dirname(self.library), "quarantine"))
        self.blender, self.validator = blender, validator
        self.validator_args, self.contracts_only_args = validator_args, contracts_only_args
        self.allow_overwrite, self.dry_run, self.timeout, self.log = allow_overwrite, dry_run, timeout, log
        os.makedirs(self.library, exist_ok=True)

    # ---------------- checks the gate does itself (cheap, no Blender)
    def precheck(self, contract_path, doc, assets):
        errs = []
        pid = doc.get("part_id")
        if not pid:
            errs.append("sidecar has no part_id")
        elif not ID_RE.match(pid):
            errs.append(f"part_id '{pid}' is not SM_/SK_ style")
        base = os.path.basename(contract_path)[:-len(".part.json")]
        if pid and base != pid:
            errs.append(f"sidecar file is '{base}.part.json' but part_id is '{pid}'")
        ver = str(doc.get("version", ""))
        if not SEMVER.match(ver):
            errs.append(f"version '{ver}' is not semver (e.g. 1.2.0)")
        if not assets:
            errs.append("no asset file (.glb/.fbx/.blend) next to the sidecar")
        listed = {f.get("path"): f.get("sha256") for f in doc.get("files") or []}
        for a in assets:
            want = listed.get(os.path.basename(a))
            if want and want != sha256(a):
                errs.append(f"{os.path.basename(a)} changed after the sidecar was written (hash mismatch); re-export")
        return errs

    # ---------------- validator
    def run_validator(self, asset, contract, report, contracts_only=False):
        if not self.validator:
            return None, "validator not configured (gate ran prechecks only)"
        fmt = dict(asset=asset, contract=contract, report=report,
                   dir=os.path.dirname(contract), contracts_dir=os.path.dirname(contract))
        tmpl = self.contracts_only_args if contracts_only else self.validator_args
        args = [a.format(**fmt) for a in tmpl.split()]
        if contracts_only or not self.blender:
            cmd = [sys.executable, self.validator] + args
        else:
            cmd = [self.blender, "--background", "--factory-startup", "--python-exit-code", "1",
                   "--python", self.validator, "--"] + args
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=self.timeout)
        except subprocess.TimeoutExpired:
            return False, f"validator timed out after {self.timeout}s"
        tail = (r.stdout + "\n" + r.stderr).strip().splitlines()[-25:]
        return r.returncode == 0, "\n".join(tail)

    # ---------------- one part
    def process_part(self, contract_path):
        contract_path = os.path.abspath(contract_path)
        d = os.path.dirname(contract_path)
        base = os.path.basename(contract_path)[:-len(".part.json")]
        assets = [os.path.join(d, base + e) for e in ASSET_EXTS if os.path.isfile(os.path.join(d, base + e))]
        report = {"part": base, "checked_utc": now(), "contract": contract_path, "assets": assets}
        try:
            with open(contract_path) as f:
                doc = json.load(f)
        except Exception as e:
            return self._reject(contract_path, assets, report, [f"sidecar is not valid JSON: {e}"], "", base)
        errs = self.precheck(contract_path, doc, assets)
        vlog = ""
        if not errs:   # version immutability before spending time in Blender
            dest = os.path.join(self.library, doc["part_id"], str(doc["version"]))
            if os.path.isdir(dest) and not self.allow_overwrite:
                hashes = {os.path.basename(a): sha256(a) for a in assets}
                try:
                    man = json.load(open(os.path.join(dest, "manifest.json")))
                except Exception:
                    man = {}
                if man.get("sha256") == hashes and man.get("contract_sha256") == contract_hash(doc):
                    self.log(f"[same]  {doc['part_id']} {doc['version']} already in library, identical; cleared from staging")
                    if not self.dry_run:
                        self._cleanup(contract_path, assets)
                    return True
                errs.append(f"{doc['part_id']} {doc['version']} already exists with different content; bump the version")
        if not errs:
            rep = os.path.join(d, base + ".report.json")
            ok, vlog = self.run_validator(assets[0], contract_path, rep)
            if ok is False:
                errs.append("validator failed (see validator_log / validator report)")
            if os.path.isfile(rep):
                try:
                    report["validator_report"] = json.load(open(rep))
                except Exception:
                    pass
            report["validator"] = "passed" if ok else ("skipped" if ok is None else "failed")
        if errs:
            return self._reject(contract_path, assets, report, errs, vlog, base)
        return self._publish(contract_path, assets, doc, report, vlog)

    def _publish(self, contract_path, assets, doc, report, vlog):
        pid, ver = doc["part_id"], str(doc["version"])
        dest = os.path.join(self.library, pid, ver)
        hashes = {os.path.basename(a): sha256(a) for a in assets}
        if self.dry_run:
            self.log(f"[pass]  {pid} {ver} (dry run, not published)"); return True
        tmp = dest + ".incoming"
        shutil.rmtree(tmp, ignore_errors=True); os.makedirs(tmp)
        for a in assets:
            shutil.copy2(a, tmp)
        shutil.copy2(contract_path, tmp)
        report["result"] = "published"
        write_json(os.path.join(tmp, "manifest.json"),
                   {"part_id": pid, "version": ver, "published_utc": now(), "sha256": hashes,
                    "contract_sha256": contract_hash(doc),
                    "validator": report.get("validator")})
        write_json(os.path.join(tmp, "gate_report.json"), report)
        if os.path.isdir(dest):
            shutil.rmtree(dest)
        os.replace(tmp, dest)
        self._update_index(pid, ver, doc, dest)
        self._cleanup(contract_path, assets)
        self.log(f"[pass]  {pid} {ver} -> {os.path.relpath(dest)}")
        return True

    def _reject(self, contract_path, assets, report, errs, vlog, pid):
        report["result"] = "rejected"; report["errors"] = errs
        if vlog:
            report["validator_log"] = vlog
        self.log(f"[FAIL]  {pid}: " + "; ".join(errs))
        if self.dry_run:
            return False
        q = os.path.join(self.quarantine, f"{pid}__{now()}")
        os.makedirs(q, exist_ok=True)
        for p in assets + [contract_path]:
            if os.path.isfile(p):
                shutil.move(p, q)
        rep = os.path.join(os.path.dirname(contract_path), pid + ".report.json")
        if os.path.isfile(rep):
            shutil.move(rep, os.path.join(q, "validator_report.json"))
        write_json(os.path.join(q, "gate_report.json"), report)
        return False

    def _cleanup(self, contract_path, assets):
        for p in assets + [contract_path, contract_path[:-len(".part.json")] + ".report.json"]:
            if os.path.isfile(p):
                os.remove(p)

    def _update_index(self, pid, ver, doc, dest):
        ip = os.path.join(self.library, "index.json")
        idx = {"parts": {}}
        if os.path.isfile(ip):
            try:
                idx = json.load(open(ip))
            except Exception:
                pass
        e = idx["parts"].setdefault(pid, {"versions": []})
        if ver not in e["versions"]:
            e["versions"].append(ver)
        e["versions"].sort(key=lambda v: [int(x) if x.isdigit() else x for x in re.split(r"[.+-]", v)])
        e["latest"] = e["versions"][-1]
        e["category"] = doc.get("category")
        e["paintable_slots"] = [s.get("name") for s in doc.get("material_slots") or [] if s.get("paintable")]
        e["sockets"] = [s.get("name") for s in doc.get("sockets") or []]
        idx["updated_utc"] = now()
        write_json(ip, idx)

    # ---------------- folder
    def process_staging(self, staging):
        sidecars = sorted(os.path.join(staging, f) for f in os.listdir(staging) if f.endswith(".part.json"))
        ok = fail = 0
        for c in sidecars:
            if not stable(c, 0.5):
                continue
            if self.process_part(c):
                ok += 1
            else:
                fail += 1
        orphans = [f for f in os.listdir(staging) if f.endswith(ASSET_EXTS)
                   and not os.path.isfile(os.path.join(staging, os.path.splitext(f)[0] + ".part.json"))]
        for o in orphans:
            self.log(f"[wait]  {o} has no sidecar yet")
        return ok, fail

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--staging", required=True)
    ap.add_argument("--library", required=True)
    ap.add_argument("--quarantine")
    ap.add_argument("--blender", default=os.environ.get("BLENDER"))
    ap.add_argument("--validator", default=os.environ.get("NODRONE_VALIDATOR"))
    ap.add_argument("--validator-args", default="--parts {asset} --report {report}")
    ap.add_argument("--contracts-only-args", default="--contracts-only {contract} --report {report}")
    ap.add_argument("--allow-overwrite", action="store_true", help="replace an existing version (not recommended)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--watch", type=float, metavar="SECONDS", help="poll staging forever")
    a = ap.parse_args(argv)
    g = Gate(a.library, a.quarantine, a.blender, a.validator, a.validator_args,
             a.contracts_only_args, a.allow_overwrite, a.dry_run)
    if a.watch:
        print(f"watching {a.staging} every {a.watch}s (Ctrl+C to stop)")
        while True:
            g.process_staging(a.staging); time.sleep(a.watch)
    ok, fail = g.process_staging(a.staging)
    print(f"{ok} published, {fail} rejected")
    return 1 if fail else 0

if __name__ == "__main__":
    sys.exit(main())
