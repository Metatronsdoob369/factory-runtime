const CANONICAL_FACTORY_ROOT = "/home/themachinist/factory_runtime";
const FORBIDDEN_MAC_ROOT = "/Users/joewales/Factory_runtime";

export function assertFactoryRoot(): string {
  const cwd = process.cwd();
  const root = process.env.FACTORY_ROOT || CANONICAL_FACTORY_ROOT;

  if (root.startsWith(FORBIDDEN_MAC_ROOT) || cwd.startsWith(FORBIDDEN_MAC_ROOT)) {
    console.error(
      `Fatal: refusing to run on Mac path ${FORBIDDEN_MAC_ROOT} (empty / not the factory runtime).`
    );
    process.exit(1);
  }

  if (root !== CANONICAL_FACTORY_ROOT) {
    console.error(`Fatal: FACTORY_ROOT pin is ${CANONICAL_FACTORY_ROOT}, got '${root}'.`);
    process.exit(1);
  }

  try {
    process.chdir(root);
  } catch {
    console.error(`Fatal: cannot chdir to FACTORY_ROOT ${root}.`);
    process.exit(1);
  }

  return root;
}

export { CANONICAL_FACTORY_ROOT, FORBIDDEN_MAC_ROOT };
