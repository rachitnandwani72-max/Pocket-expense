import AppKit
import Foundation

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
let mark = NSImage(contentsOf: root.appendingPathComponent("public/favicon.svg"))!
let social = NSImage(contentsOf: root.appendingPathComponent("public/og-expense-studio.svg"))!

func save(_ image: NSImage, width: Int, height: Int, path: String, splash: Bool = false) {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: width,
        pixelsHigh: height,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSGraphicsContext.current?.imageInterpolation = .high
    if splash {
        NSColor(calibratedRed: 1, green: 248.0/255, blue: 241.0/255, alpha: 1).setFill()
        NSRect(x: 0, y: 0, width: width, height: height).fill()
        let size = CGFloat(Int(Double(min(width, height)) * 0.37))
        image.draw(in: NSRect(x: (CGFloat(width)-size)/2, y: (CGFloat(height)-size)/2, width: size, height: size))
    } else {
        image.draw(in: NSRect(x: 0, y: 0, width: width, height: height))
    }
    NSGraphicsContext.current?.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    let data = bitmap.representation(using: .png, properties: [:])!
    try! data.write(to: root.appendingPathComponent(path))
}

for size in [32, 180, 192, 512, 1024] {
    let file = size == 32 ? "public/favicon-32.png" :
        size == 180 ? "public/apple-touch-icon.png" : "public/app-icon-\(size).png"
    save(mark, width: size, height: size, path: file)
}
save(social, width: 1728, height: 910, path: "public/og-expense-studio.png")

for (density, size, foreground) in [
    ("mdpi", 48, 108), ("hdpi", 72, 162), ("xhdpi", 96, 216),
    ("xxhdpi", 144, 324), ("xxxhdpi", 192, 432)
] {
    let directory = "android/app/src/main/res/mipmap-\(density)"
    save(mark, width: size, height: size, path: "\(directory)/ic_launcher.png")
    save(mark, width: size, height: size, path: "\(directory)/ic_launcher_round.png")
    save(mark, width: foreground, height: foreground, path: "\(directory)/ic_launcher_foreground.png")
}

for (name, width, height) in [
    ("drawable/splash.png", 480, 320),
    ("drawable-port-mdpi/splash.png", 320, 480),
    ("drawable-port-hdpi/splash.png", 480, 800),
    ("drawable-port-xhdpi/splash.png", 720, 1280),
    ("drawable-port-xxhdpi/splash.png", 960, 1600),
    ("drawable-port-xxxhdpi/splash.png", 1280, 1920),
    ("drawable-land-mdpi/splash.png", 480, 320),
    ("drawable-land-hdpi/splash.png", 800, 480),
    ("drawable-land-xhdpi/splash.png", 1280, 720),
    ("drawable-land-xxhdpi/splash.png", 1600, 960),
    ("drawable-land-xxxhdpi/splash.png", 1920, 1280)
] {
    save(mark, width: width, height: height, path: "android/app/src/main/res/\(name)", splash: true)
}
