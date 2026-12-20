#+build darwin
package smoke

import "base:intrinsics"
import "base:runtime"
import "core:fmt"
import "core:os"
import NS "core:sys/darwin/Foundation"
import ObjC "core:sys/darwin/ObjectiveC"

Workspace_Id :: ^NS.Object
workspace_driver: ^Driver
workspace_observer, workspace_center, workspace_name: Workspace_Id

workspace_front :: proc() -> i32 {
 ws := intrinsics.objc_send(Workspace_Id, Workspace_Id(intrinsics.objc_find_class("NSWorkspace")), "sharedWorkspace")
 app := intrinsics.objc_send(Workspace_Id, ws, "frontmostApplication")
 if app == nil {return 0}
 return intrinsics.objc_send(i32, app, "processIdentifier")
}
workspace_sample :: proc(d: ^Driver, label: string) {
 pid := workspace_front()
 fmt.println("workspace:", label, "front PID:", pid, "baseline:", d.workspace_before)
 if pid != d.workspace_before || pid == i32(os.get_pid()) {d.workspace_failed = true}
}
workspace_activation :: proc "c" (self: rawptr, sel: ObjC.SEL, note: rawptr) {
 context = runtime.default_context()
 d := workspace_driver
 if d == nil {return}
 info := intrinsics.objc_send(Workspace_Id, Workspace_Id(note), "userInfo")
 key := NS.String.alloc()->initWithOdinString("NSWorkspaceApplicationKey")
 app := intrinsics.objc_send(Workspace_Id, info, "objectForKey:", key)
 intrinsics.objc_send(nil, key, "release")
 if app == nil {d.workspace_failed = true} else {
  pid := intrinsics.objc_send(i32, app, "processIdentifier")
  fmt.println("workspace activation PID:", pid)
  if pid != d.workspace_before || pid == i32(os.get_pid()) {d.workspace_failed = true}
 }
 workspace_sample(d, "activation")
}
workspace_install :: proc(d: ^Driver) -> bool {
 cls := ObjC.objc_allocateClassPair(intrinsics.objc_find_class("NSObject"), "NodettoSmokeWorkspaceObserver", 0)
 if cls == nil || !bool(ObjC.class_addMethod(cls, ObjC.sel_registerName("activated:"), auto_cast workspace_activation, "v@:@")) {return false}
 ObjC.objc_registerClassPair(cls)
 workspace_observer = intrinsics.objc_send(Workspace_Id, Workspace_Id(cls), "new")
 ws := intrinsics.objc_send(Workspace_Id, Workspace_Id(intrinsics.objc_find_class("NSWorkspace")), "sharedWorkspace")
 workspace_center = intrinsics.objc_send(Workspace_Id, ws, "notificationCenter")
 workspace_name = NS.String.alloc()->initWithOdinString("NSWorkspaceDidActivateApplicationNotification")
 workspace_driver = d
 intrinsics.objc_send(nil, workspace_center, "addObserver:selector:name:object:", workspace_observer, ObjC.sel_registerName("activated:"), workspace_name, rawptr(nil))
 return true
}
workspace_remove :: proc() {
 intrinsics.objc_send(nil, workspace_center, "removeObserver:", workspace_observer)
 workspace_driver = nil
 intrinsics.objc_send(nil, workspace_observer, "release")
 intrinsics.objc_send(nil, workspace_name, "release")
}
