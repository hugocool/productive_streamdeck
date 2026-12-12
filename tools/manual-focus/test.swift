import Foundation

// Only the upstream mouse-release callback is compiled below. No AppKit or operating system hooks.
enum Refresh { case globalObserverLeftMouseUp }
struct RunSessionGuard {
    static var isServerEnabled: RunSessionGuard? { enabled ? RunSessionGuard() : nil }
}
struct Desk: Equatable {
    let id: Int
    func focusWorkspace() -> Bool { writes.append(id); return true }
}
struct Display { let activeWorkspace: Desk }
struct Point { let monitorApproximation: Display }
struct Focus { let workspace: Desk }
var enabled = true
var writes: [Int] = []
var refreshes = 0
var reset = 0
var focus = Focus(workspace: Desk(id: 1))
var mouseLocation = Point(monitorApproximation: Display(activeWorkspace: Desk(id: 2)))
func resetManipulatedWithMouseIfPossible() async throws { reset += 1 }
func runLightSession(_ event: Refresh, _ token: RunSessionGuard, body: () -> Bool) async throws -> Bool { body() }
func scheduleRefreshSession(_ event: Refresh) { refreshes += 1 }
enum NSEvent {
    enum Event { case leftMouseUp }
    static var listener: ((Int)->Void)?
    static func addGlobalMonitorForEvents(matching: Event, _ fn: @escaping (Int)->Void) { listener = fn }
}
@main struct Regression {
    @MainActor static func main() async {
        // CALLBACK
        for input in [(false,1,2),(true,1,1),(true,2,1),(true,2,3),(true,3,1)] {
            enabled = input.0
            focus = Focus(workspace: Desk(id:input.1))
            mouseLocation = Point(monitorApproximation: Display(activeWorkspace: Desk(id:input.2)))
            NSEvent.listener!(0)
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
        print("workspace focus requests",writes,"refreshes",refreshes,"drag resets",reset)
        guard writes.isEmpty && refreshes==4 && reset==4 else {exit(1)}
    }
}
