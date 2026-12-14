import AppKit
import CoreGraphics
import Foundation

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: generate-icon <output.icns>\n", stderr)
    exit(1)
}

let outputIcnsPath = CommandLine.arguments[1]
let outUrl = URL(fileURLWithPath: outputIcnsPath)
try FileManager.default.createDirectory(
    at: outUrl.deletingLastPathComponent(),
    withIntermediateDirectories: true
)

func renderIconPng(pixelSize: Int, pointSize: Int) -> Data? {
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: pixelSize,
        pixelsHigh: pixelSize,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    ) else { return nil }
    rep.size = NSSize(width: pointSize, height: pointSize)

    NSGraphicsContext.saveGraphicsState()
    guard let nsCtx = NSGraphicsContext(bitmapImageRep: rep) else {
        NSGraphicsContext.restoreGraphicsState()
        return nil
    }
    NSGraphicsContext.current = nsCtx
    let cg = nsCtx.cgContext
    let s = CGFloat(pixelSize)

    cg.clear(CGRect(x: 0, y: 0, width: s, height: s))

    // macOS icon squircle padding (~9.5% inset)
    let pad = s * 0.095
    let cardRect = CGRect(x: pad, y: pad, width: s - pad * 2, height: s - pad * 2)
    let corner = cardRect.width * 0.225
    let cardPath = CGPath(
        roundedRect: cardRect,
        cornerWidth: corner,
        cornerHeight: corner,
        transform: nil
    )

    // Clip to squircle and fill dark tactical obsidian gradient
    cg.saveGState()
    cg.addPath(cardPath)
    cg.clip()

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let bgColors = [
        CGColor(red: 0.06, green: 0.12, blue: 0.16, alpha: 1.0),
        CGColor(red: 0.03, green: 0.045, blue: 0.065, alpha: 1.0),
    ] as CFArray
    if let bgGrad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 1.0]) {
        cg.drawRadialGradient(
            bgGrad,
            startCenter: CGPoint(x: s * 0.5, y: s * 0.56),
            startRadius: 0,
            endCenter: CGPoint(x: s * 0.5, y: s * 0.5),
            endRadius: cardRect.width * 0.72,
            options: [.drawsAfterEndLocation]
        )
    }

    let center = CGPoint(x: s * 0.5, y: s * 0.5)
    let maxR = cardRect.width * 0.37

    // Radar sweep sector (top-right wedge ~58 deg)
    let startAngle = CGFloat.pi * 0.12
    let endAngle = CGFloat.pi * 0.44
    cg.saveGState()
    let sweepPath = CGMutablePath()
    sweepPath.move(to: center)
    sweepPath.addArc(center: center, radius: maxR, startAngle: startAngle, endAngle: endAngle, clockwise: false)
    sweepPath.closeSubpath()
    cg.addPath(sweepPath)
    cg.clip()

    let sweepColors = [
        CGColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 0.36),
        CGColor(red: 0.06, green: 0.73, blue: 0.51, alpha: 0.03),
    ] as CFArray
    if let sweepGrad = CGGradient(colorsSpace: colorSpace, colors: sweepColors, locations: [0.0, 1.0]) {
        cg.drawLinearGradient(
            sweepGrad,
            start: CGPoint(
                x: center.x + cos(endAngle) * maxR,
                y: center.y + sin(endAngle) * maxR
            ),
            end: CGPoint(
                x: center.x + cos(startAngle) * maxR,
                y: center.y + sin(startAngle) * maxR
            ),
            options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
        )
    }
    cg.restoreGState()

    // Concentric radar range rings
    for (idx, frac) in [1.0, 0.68, 0.36].enumerated() {
        let r = maxR * CGFloat(frac)
        let ringRect = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)
        cg.setStrokeColor(
            CGColor(
                red: 0.16,
                green: 0.84,
                blue: 0.60,
                alpha: idx == 0 ? 0.54 : 0.28
            )
        )
        cg.setLineWidth(max(1.0, s * (idx == 0 ? 0.015 : 0.010)))
        cg.strokeEllipse(in: ringRect)
    }

    // Crosshairs
    cg.setStrokeColor(CGColor(red: 0.16, green: 0.84, blue: 0.60, alpha: 0.20))
    cg.setLineWidth(max(1.0, s * 0.008))
    cg.move(to: CGPoint(x: center.x - maxR * 1.06, y: center.y))
    cg.addLine(to: CGPoint(x: center.x + maxR * 1.06, y: center.y))
    cg.move(to: CGPoint(x: center.x, y: center.y - maxR * 1.06))
    cg.addLine(to: CGPoint(x: center.x, y: center.y + maxR * 1.06))
    cg.strokePath()

    // Leading radar sweep arm
    cg.setStrokeColor(CGColor(red: 0.25, green: 0.95, blue: 0.68, alpha: 0.94))
    cg.setLineWidth(max(1.2, s * 0.016))
    cg.setLineCap(.round)
    cg.move(to: center)
    cg.addLine(
        to: CGPoint(
            x: center.x + cos(endAngle) * maxR,
            y: center.y + sin(endAngle) * maxR
        )
    )
    cg.strokePath()

    // Emerald RF blip inside sweep
    let blip1 = CGPoint(
        x: center.x + cos(CGFloat.pi * 0.33) * (maxR * 0.64),
        y: center.y + sin(CGFloat.pi * 0.33) * (maxR * 0.64)
    )
    let blip1Halo = s * 0.052
    cg.setFillColor(CGColor(red: 0.16, green: 0.92, blue: 0.64, alpha: 0.28))
    cg.fillEllipse(in: CGRect(x: blip1.x - blip1Halo, y: blip1.y - blip1Halo, width: blip1Halo * 2, height: blip1Halo * 2))
    let blip1Core = s * 0.022
    cg.setFillColor(CGColor(red: 0.42, green: 0.99, blue: 0.76, alpha: 1.0))
    cg.fillEllipse(in: CGRect(x: blip1.x - blip1Core, y: blip1.y - blip1Core, width: blip1Core * 2, height: blip1Core * 2))

    // Amber "Extra Attention" target blip (bottom-left quadrant)
    let blip2 = CGPoint(
        x: center.x + cos(CGFloat.pi * 1.22) * (maxR * 0.56),
        y: center.y + sin(CGFloat.pi * 1.22) * (maxR * 0.56)
    )
    let blip2Halo = s * 0.048
    cg.setFillColor(CGColor(red: 0.98, green: 0.73, blue: 0.15, alpha: 0.26))
    cg.fillEllipse(in: CGRect(x: blip2.x - blip2Halo, y: blip2.y - blip2Halo, width: blip2Halo * 2, height: blip2Halo * 2))
    let blip2Core = s * 0.021
    cg.setFillColor(CGColor(red: 0.99, green: 0.78, blue: 0.22, alpha: 1.0))
    cg.fillEllipse(in: CGRect(x: blip2.x - blip2Core, y: blip2.y - blip2Core, width: blip2Core * 2, height: blip2Core * 2))

    // Center operator beacon
    let centerHalo = s * 0.046
    cg.setFillColor(CGColor(red: 0.16, green: 0.92, blue: 0.64, alpha: 0.30))
    cg.fillEllipse(in: CGRect(x: center.x - centerHalo, y: center.y - centerHalo, width: centerHalo * 2, height: centerHalo * 2))
    let centerDot = s * 0.024
    cg.setFillColor(CGColor(red: 0.94, green: 1.0, blue: 0.97, alpha: 1.0))
    cg.fillEllipse(in: CGRect(x: center.x - centerDot, y: center.y - centerDot, width: centerDot * 2, height: centerDot * 2))

    cg.restoreGState()

    // Subtle metallic emerald rim around squircle
    cg.addPath(cardPath)
    cg.setStrokeColor(CGColor(red: 0.22, green: 0.88, blue: 0.65, alpha: 0.38))
    cg.setLineWidth(max(1.0, s * 0.012))
    cg.strokePath()

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])
}

func appendUInt32BE(_ value: UInt32, to data: inout Data) {
    var be = value.bigEndian
    withUnsafeBytes(of: &be) { data.append(contentsOf: $0) }
}

// Standard macOS ICNS PNG chunk types (1x and Retina @2x representations)
let icnsEntries: [(String, Int, Int)] = [
    ("icp4", 16, 16),
    ("ic11", 32, 16),
    ("icp5", 32, 32),
    ("ic12", 64, 32),
    ("ic07", 128, 128),
    ("ic13", 256, 128),
    ("ic08", 256, 256),
    ("ic14", 512, 256),
    ("ic09", 512, 512),
    ("ic10", 1024, 512),
]

var chunks = Data()
for (osType, px, pt) in icnsEntries {
    guard let png = renderIconPng(pixelSize: px, pointSize: pt) else {
        fputs("Failed rendering \(osType) (\(px)px)\n", stderr)
        exit(1)
    }
    chunks.append(contentsOf: osType.utf8)
    appendUInt32BE(UInt32(8 + png.count), to: &chunks)
    chunks.append(png)
}

var icns = Data()
icns.append(contentsOf: "icns".utf8)
appendUInt32BE(UInt32(8 + chunks.count), to: &icns)
icns.append(chunks)

try icns.write(to: outUrl)
