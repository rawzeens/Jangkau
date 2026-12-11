// Jangkau input helper for macOS.
// Reads one command per line on stdin and posts matching CGEvents:
//   M x y | D b x y | U b x y | W dx dy | K keycode down | R | P
// Coordinates are global display points (top-left of the main display is 0,0).
// Posting events needs the Accessibility permission of the app that launched us.
// Run with --dry-run to print the events instead of posting them.

import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

let dryRun = CommandLine.arguments.contains("--dry-run")
let source = CGEventSource(stateID: .hidSystemState)

var buttonsDown = Set<Int>()
var keysDown = Set<UInt16>()
var modifiersDown = Set<UInt16>()
var lastPoint = CGPoint.zero
var lastDownAt: TimeInterval = 0
var lastDownButton = -1
var lastDownPoint = CGPoint.zero
var clickCount: Int64 = 1

let modifierFlags: [UInt16: CGEventFlags] = [
    0x38: .maskShift, 0x3C: .maskShift,
    0x3B: .maskControl, 0x3E: .maskControl,
    0x3A: .maskAlternate, 0x3D: .maskAlternate,
    0x37: .maskCommand, 0x36: .maskCommand,
    0x3F: .maskSecondaryFn,
]

// Hardware arrow and navigation keys carry these flags; some apps check for them.
let arrowKeys: Set<UInt16> = [0x7B, 0x7C, 0x7D, 0x7E]
let functionKeys: Set<UInt16> = [
    0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F,
    0x69, 0x6B, 0x71, 0x6A, 0x40, 0x4F, 0x50, 0x5A,
    0x72, 0x73, 0x74, 0x75, 0x77, 0x79,
]

func currentFlags() -> CGEventFlags {
    var flags: CGEventFlags = []
    for key in modifiersDown {
        if let flag = modifierFlags[key] { flags.insert(flag) }
    }
    return flags
}

func post(_ event: CGEvent?, _ label: String, extraFlags: CGEventFlags = []) {
    guard let event = event else {
        print("ERR could not create \(label)")
        return
    }
    var flags = currentFlags()
    flags.formUnion(extraFlags)
    event.flags = flags
    if dryRun {
        print("EVENT \(label) flags=\(flags.rawValue)")
        return
    }
    event.post(tap: .cghidEventTap)
}

struct ButtonKinds {
    let down: CGEventType
    let up: CGEventType
    let drag: CGEventType
    let button: CGMouseButton
}

func kinds(_ button: Int) -> ButtonKinds {
    switch button {
    case 2: return ButtonKinds(down: .rightMouseDown, up: .rightMouseUp, drag: .rightMouseDragged, button: .right)
    case 1: return ButtonKinds(down: .otherMouseDown, up: .otherMouseUp, drag: .otherMouseDragged, button: .center)
    default: return ButtonKinds(down: .leftMouseDown, up: .leftMouseUp, drag: .leftMouseDragged, button: .left)
    }
}

func move(_ point: CGPoint) {
    lastPoint = point
    // While a button is held the system expects drag events, not plain moves.
    if let held = [0, 2, 1].first(where: { buttonsDown.contains($0) }) {
        let k = kinds(held)
        let event = CGEvent(mouseEventSource: source, mouseType: k.drag, mouseCursorPosition: point, mouseButton: k.button)
        event?.setIntegerValueField(.mouseEventClickState, value: clickCount)
        post(event, "drag \(held) \(point.x) \(point.y)")
    } else {
        post(CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left), "move \(point.x) \(point.y)")
    }
}

// clicks: clicks in a row as the viewer counted them. Without it the count is guessed
// from when presses arrive here, which a slow network can bunch into a double-click.
func button(_ button: Int, down: Bool, at point: CGPoint, clicks: Int? = nil) {
    lastPoint = point
    let k = kinds(button)
    if down {
        let now = ProcessInfo.processInfo.systemUptime
        let near = abs(point.x - lastDownPoint.x) <= 4 && abs(point.y - lastDownPoint.y) <= 4
        if let clicks = clicks, (1...9).contains(clicks) {
            clickCount = Int64(clicks)
        } else if button == lastDownButton && near && now - lastDownAt <= NSEvent.doubleClickInterval {
            clickCount += 1
        } else {
            clickCount = 1
        }
        lastDownAt = now
        lastDownButton = button
        lastDownPoint = point
        buttonsDown.insert(button)
    } else {
        if let clicks = clicks, (1...9).contains(clicks) { clickCount = Int64(clicks) }
        buttonsDown.remove(button)
    }
    let event = CGEvent(mouseEventSource: source, mouseType: down ? k.down : k.up, mouseCursorPosition: point, mouseButton: k.button)
    event?.setIntegerValueField(.mouseEventClickState, value: clickCount)
    if button == 1 { event?.setIntegerValueField(.mouseEventButtonNumber, value: 2) }
    post(event, "\(down ? "down" : "up") \(button) \(point.x) \(point.y) clicks=\(clickCount)")
}

func wheel(dx: Int32, dy: Int32) {
    let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0)
    post(event, "wheel \(dx) \(dy)")
}

func key(_ code: UInt16, down: Bool) {
    if modifierFlags[code] != nil {
        if down { modifiersDown.insert(code) } else { modifiersDown.remove(code) }
        let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        event?.type = .flagsChanged
        post(event, "modifier \(code) \(down ? "down" : "up")")
        return
    }
    if down { keysDown.insert(code) } else { keysDown.remove(code) }
    var extra: CGEventFlags = []
    if arrowKeys.contains(code) { extra.formUnion([.maskNumericPad, .maskSecondaryFn]) }
    if functionKeys.contains(code) { extra.insert(.maskSecondaryFn) }
    post(CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down), "key \(code) \(down ? "down" : "up")", extraFlags: extra)
}

func releaseAll() {
    for code in Array(keysDown) { key(code, down: false) }
    for held in Array(buttonsDown) { button(held, down: false, at: lastPoint) }
    for code in Array(modifiersDown) { key(code, down: false) }
}

func number(_ parts: [Substring], _ index: Int) -> Double? {
    guard index < parts.count, let value = Double(parts[index]), value.isFinite else { return nil }
    return value
}

print("READY trusted=\(AXIsProcessTrusted() ? 1 : 0)")

while let line = readLine() {
    let parts = line.split(separator: " ")
    guard let command = parts.first else { continue }
    switch command {
    case "M":
        guard let x = number(parts, 1), let y = number(parts, 2) else { print("ERR bad move"); continue }
        move(CGPoint(x: x, y: y))
    case "D", "U":
        guard let b = number(parts, 1), let x = number(parts, 2), let y = number(parts, 3) else { print("ERR bad button"); continue }
        button(Int(b), down: command == "D", at: CGPoint(x: x, y: y), clicks: number(parts, 4).map { Int($0) })
    case "W":
        guard let dx = number(parts, 1), let dy = number(parts, 2) else { print("ERR bad wheel"); continue }
        wheel(dx: Int32(max(-10000, min(10000, dx))), dy: Int32(max(-10000, min(10000, dy))))
    case "K":
        guard let code = number(parts, 1), let down = number(parts, 2), code >= 0, code < 256 else { print("ERR bad key"); continue }
        key(UInt16(code), down: down == 1)
    case "R":
        releaseAll()
    case "P":
        print("PONG trusted=\(AXIsProcessTrusted() ? 1 : 0)")
    default:
        print("ERR unknown command")
    }
}

releaseAll()
