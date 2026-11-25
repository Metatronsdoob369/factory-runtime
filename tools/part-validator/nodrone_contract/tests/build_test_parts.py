
import bpy, bmesh, json, sys, os, math
def clear():
    for c in (bpy.data.objects,bpy.data.meshes,bpy.data.materials,bpy.data.images):
        for i in list(c): c.remove(i)
def build(c, path, bad=False, lod1=False):
    clear()
    pid=c["part_id"]; mn,mx=c["bounds"]["min"],c["bounds"]["max"]
    def boxmesh(name, shrink=0.0):
        bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1.0)
        for v in bm.verts:
            for i in range(3):
                t=v.co[i]+0.5; v.co[i]=mn[i]+t*(mx[i]-mn[i])
        me=bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
        uvm=me.uv_layers.new(name="UV_Main"); uvl=me.uv_layers.new(name="UV_Livery")
        for fi,p in enumerate(me.polygons):
            cx,cy=(fi%3)/3,(fi//3)/2
            if bad: cx,cy=0,0
            for k,li in enumerate(p.loop_indices):
                du,dv=[(0,0),(1,0),(1,1),(0,1)][k]
                uvl.data[li].uv=(cx+0.02+du*0.29, cy+0.02+dv*0.46)
                uvm.data[li].uv=(du,dv)
            p.material_index=0 if fi<4 else 1
        return me
    me=boxmesh(pid)
    if bad:
        me.transform(__import__("mathutils").Matrix.Scale(100,4))
    o=bpy.data.objects.new(pid,me); bpy.context.scene.collection.objects.link(o)
    slots=[m["slot"] for m in c["materials"]]
    if bad: slots=[slots[0]+".001"]
    for s in slots:
        mat=bpy.data.materials.new(s); mat.use_nodes=True
        # reference the livery UV map so glTF keeps the second channel
        nt=mat.node_tree; uvn=nt.nodes.new("ShaderNodeUVMap"); uvn.uv_map="UV_Livery"
        tex=nt.nodes.new("ShaderNodeTexImage")
        img=bpy.data.images.new(s+"_mask",8,8); tex.image=img
        nt.links.new(uvn.outputs[0],tex.inputs[0])
        nt.links.new(tex.outputs[0],nt.nodes["Principled BSDF"].inputs["Base Color"])
        me.materials.append(mat)
    if lod1:
        me1=boxmesh(pid+"_LOD1"); 
        o1=bpy.data.objects.new(pid+"_LOD1",me1); bpy.context.scene.collection.objects.link(o1)
        for m in me.materials: me1.materials.append(m)
    if not bad:
        for s in c["sockets"]:
            e=bpy.data.objects.new("SOCKET_"+s["name"],None); bpy.context.scene.collection.objects.link(e)
            e.parent=o; e.location=s["location"]
            e.rotation_euler=[math.radians(a) for a in s.get("rotation_deg",[0,0,0])]
    if path.endswith(".fbx"):
        bpy.ops.export_scene.fbx(filepath=path, apply_unit_scale=True, apply_scale_options='FBX_SCALE_UNITS', bake_space_transform=False, add_leaf_bones=False)
    else:
        for img in bpy.data.images:
            try:
                img.pack()
            except Exception as e: print('pack',e)
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB')
ex=sys.argv[1]; bad=sys.argv[2]
L=lambda n: json.load(open(f"{ex}/{n}.part.json"))
build(L("SM_Body"), f"{ex}/SM_Body.fbx", lod1=True)
build(L("SM_RearWing"), f"{ex}/SM_RearWing.glb")
build(L("SM_Wheel"), f"{ex}/SM_Wheel.glb")
os.makedirs(bad,exist_ok=True)
build(L("SM_RearWing"), f"{bad}/SM_RearWing.glb", bad=True)
print("built")
