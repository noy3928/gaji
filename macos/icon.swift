import Cocoa

// Draws the app icon: usage — swift icon.swift <output.png>

let size: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

func color(_ hex: Int) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
}

// macOS icon grid: an 824pt plate centred on a 1024pt canvas.
let plate = NSRect(x: 100, y: 100, width: 824, height: 824)
color(0xF7F7F5).setFill()
NSBezierPath(roundedRect: plate, xRadius: 186, yRadius: 186).fill()

let centre = NSPoint(x: 512, y: 512)
let tips: [(NSPoint, Int)] = [
    (NSPoint(x: 760, y: 690), 0xB9B9B6),
    (NSPoint(x: 780, y: 512), 0xB9B9B6),
    (NSPoint(x: 760, y: 334), 0xB9B9B6),
    (NSPoint(x: 264, y: 620), 0xB9B9B6),
    (NSPoint(x: 264, y: 404), 0xB9B9B6),
]
for (tip, hex) in tips {
    let path = NSBezierPath()
    path.move(to: centre)
    let mid = (centre.x + tip.x) / 2
    path.curve(to: tip, controlPoint1: NSPoint(x: mid, y: centre.y), controlPoint2: NSPoint(x: mid, y: tip.y))
    path.lineWidth = 22
    path.lineCapStyle = .round
    color(hex).setStroke()
    path.stroke()
    color(hex).setFill()
    NSBezierPath(ovalIn: NSRect(x: tip.x - 34, y: tip.y - 34, width: 68, height: 68)).fill()
}

color(0x1D1D1F).setFill()
NSBezierPath(roundedRect: NSRect(x: 392, y: 432, width: 240, height: 160), xRadius: 48, yRadius: 48).fill()

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
