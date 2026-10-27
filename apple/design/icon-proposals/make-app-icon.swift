// Sets the chosen icon art into Verbena Studio's AppIcon set. iOS and iPadOS round the square
// themselves, so they take the art whole; macOS draws no mask, so the Mac sizes set the art in the
// macOS icon grid (an 824 pt rounded square centred in 1024, corner radius 185).
//
//     swift make-app-icon.swift verbena-icon-1024.png ../../VerbenaStudio/Resources/Assets.xcassets/AppIcon.appiconset
import AppKit

let source = URL(fileURLWithPath: CommandLine.arguments[1])
let output = URL(fileURLWithPath: CommandLine.arguments[2])
guard let art = NSImage(contentsOf: source)?.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  fatalError("no art at \(source.path)")
}
let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

func render(_ pixels: Int, mac: Bool) -> Data {
  let g = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8, bytesPerRow: 0, space: sRGB,
                    bitmapInfo: mac ? CGImageAlphaInfo.premultipliedLast.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue)!
  g.interpolationQuality = .high
  g.scaleBy(x: CGFloat(pixels) / 1024, y: CGFloat(pixels) / 1024)
  if mac {
    let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
    g.addPath(CGPath(roundedRect: tile, cornerWidth: 185, cornerHeight: 185, transform: nil))
    g.clip()
    g.draw(art, in: tile)
  } else {
    g.draw(art, in: CGRect(x: 0, y: 0, width: 1024, height: 1024))
  }
  return NSBitmapImageRep(cgImage: g.makeImage()!).representation(using: .png, properties: [:])!
}

var images: [[String: String]] = []
try render(1024, mac: false).write(to: output.appendingPathComponent("icon-1024.png"))
images.append(["filename": "icon-1024.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"])
for points in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let name = "mac-\(points)@\(scale)x.png"
    try render(points * scale, mac: true).write(to: output.appendingPathComponent(name))
    images.append(["filename": name, "idiom": "mac", "scale": "\(scale)x", "size": "\(points)x\(points)"])
  }
}
let contents: [String: Any] = ["images": images, "info": ["author": "xcode", "version": 1]]
try JSONSerialization.data(withJSONObject: contents, options: [.prettyPrinted, .sortedKeys])
  .write(to: output.appendingPathComponent("Contents.json"))
print("wrote \(images.count) icons to \(output.lastPathComponent)")
