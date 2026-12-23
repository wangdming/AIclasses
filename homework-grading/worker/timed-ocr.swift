import Foundation
import Vision
import ImageIO

guard CommandLine.arguments.count == 2 || CommandLine.arguments.count == 3 else { exit(2) }
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(3) }
let directions: [(CGImagePropertyOrientation, String)] = [(.up, "up"), (.right, "right"), (.left, "left")]
var records: [[String: Any]] = []
func recognize(_ input: CGImage, base: (Double, Double, Double, Double), region: String?) throws {
for (orientation, label) in directions {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["zh-Hans", "en-US"]
  request.usesLanguageCorrection = false
  let handler = VNImageRequestHandler(cgImage: input, orientation: orientation, options: [:])
  try handler.perform([request])
  for observation in request.results ?? [] {
    guard let candidate = observation.topCandidates(1).first else { continue }
    let rect = observation.boundingBox
    let x = Double(rect.minX), y = Double(1 - rect.maxY)
    let w = Double(rect.width), h = Double(rect.height)
    let original: (Double, Double, Double, Double)
    switch orientation {
    case .right: original = (y, 1 - x - w, h, w)
    case .left: original = (1 - y - h, x, h, w)
    default: original = (x, y, w, h)
    }
    var record: [String: Any] = ["text": candidate.string, "score": Double(candidate.confidence),
      "orientation": label,
      "box": ["x": base.0 + original.0 * base.2, "y": base.1 + original.1 * base.3,
        "w": original.2 * base.2, "h": original.3 * base.3]]
    if let region { record["region"] = region }
    records.append(record)
  }
}
}
try recognize(image,base:(0,0,1,1),region:nil)
if CommandLine.arguments.count == 3,
   let data = CommandLine.arguments[2].data(using: .utf8),
   let boxes = try? JSONSerialization.jsonObject(with: data) as? [String:[String:Double]] {
  for key in ["region1","region2"] {
    guard let box = boxes[key], let x = box["x"], let y = box["y"],
          let w = box["w"], let h = box["h"] else { continue }
    let left = max(0,x-0.025), top = max(0,y-0.025)
    let right = min(1,x+w+0.025), bottom = min(1,y+h+0.025)
    let pixels = CGRect(x:Int(left*Double(image.width)),y:Int(top*Double(image.height)),
                        width:max(1,Int((right-left)*Double(image.width))),
                        height:max(1,Int((bottom-top)*Double(image.height))))
    guard let cropped = image.cropping(to:pixels) else { continue }
    try recognize(cropped,base:(left,top,right-left,bottom-top),region:key)
  }
}
let data = try JSONSerialization.data(withJSONObject: records)
print(String(decoding: data, as: UTF8.self))
