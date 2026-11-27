import UIKit
import WebKit
import PhotosUI
import Vision

private final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    private let wwwRoot: URL?

    override init() {
        self.wwwRoot = Bundle.main.resourceURL?.appendingPathComponent("www", isDirectory: true)
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url, let wwwRoot = wwwRoot else {
            urlSchemeTask.didFailWithError(NSError(domain: "AppSchemeHandler", code: 404))
            return
        }

        var relativePath = url.path
        if relativePath.isEmpty || relativePath == "/" {
            relativePath = "/index.html"
        }
        if relativePath.hasPrefix("/") {
            relativePath.removeFirst()
        }

        let candidateURL = wwwRoot.appendingPathComponent(relativePath).standardizedFileURL
        let rootPath = wwwRoot.standardizedFileURL.path
        guard candidateURL.path.hasPrefix(rootPath) else {
            urlSchemeTask.didFailWithError(NSError(domain: "AppSchemeHandler", code: 403))
            return
        }

        var fileURL = candidateURL
        if !FileManager.default.fileExists(atPath: fileURL.path) {
            fileURL = wwwRoot.appendingPathComponent("index.html")
        }

        do {
            let data = try Data(contentsOf: fileURL)
            let mime = mimeType(for: fileURL.pathExtension.lowercased())
            let headers: [String: String] = [
                "Content-Type": mime,
                "Content-Length": "\(data.count)",
                "Cache-Control": "no-cache"
            ]
            let response = HTTPURLResponse(
                url: url,
                statusCode: 200,
                httpVersion: "HTTP/1.1",
                headerFields: headers
            )!
            urlSchemeTask.didReceive(response)
            urlSchemeTask.didReceive(data)
            urlSchemeTask.didFinish()
        } catch {
            urlSchemeTask.didFailWithError(error)
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        // Synchronous local file reads complete immediately.
    }

    private func mimeType(for ext: String) -> String {
        switch ext {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "svg": return "image/svg+xml"
        case "json": return "application/json; charset=utf-8"
        case "wasm": return "application/wasm"
        case "woff2": return "font/woff2"
        default: return "application/octet-stream"
        }
    }
}

private final class SaveCallbackContext: NSObject {
    let requestId: String
    init(requestId: String) {
        self.requestId = requestId
    }
}

final class ViewController: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, PHPickerViewControllerDelegate, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    private var webView: WKWebView!
    private var pendingPhotoRequestId: String?

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 11 / 255, green: 11 / 255, blue: 15 / 255, alpha: 1)

        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AppSchemeHandler(), forURLScheme: "app")
        config.allowsInlineMediaPlayback = true

        let contentController = WKUserContentController()
        contentController.add(self, name: "localFaceNative")
        config.userContentController = contentController

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 11 / 255, green: 11 / 255, blue: 15 / 255, alpha: 1)
        webView.scrollView.backgroundColor = UIColor(red: 11 / 255, green: 11 / 255, blue: 15 / 255, alpha: 1)
        webView.scrollView.bounces = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.minimumZoomScale = 1.0
        webView.scrollView.maximumZoomScale = 1.0
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        view.addSubview(webView)

        if let appURL = URL(string: "app://localhost/index.html") {
            webView.load(URLRequest(url: appURL))
        }
    }

    // MARK: - Strict Offline WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let scheme = navigationAction.request.url?.scheme?.lowercased() else {
            decisionHandler(.cancel)
            return
        }
        let allowedSchemes: Set<String> = ["app", "data", "blob", "about"]
        if allowedSchemes.contains(scheme) {
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
        }
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "localFaceNative",
              let body = message.body as? [String: Any],
              let requestId = body["requestId"] as? String,
              let action = body["action"] as? String else {
            return
        }

        switch action {
        case "pickPhoto":
            presentPhotoPicker(requestId: requestId)
        case "captureCamera":
            presentCamera(requestId: requestId)
        case "saveImage":
            let dataUrl = body["dataUrl"] as? String ?? ""
            saveImageToLibrary(requestId: requestId, dataUrl: dataUrl)
        case "detectFaceLandmarks":
            let dataUrl = body["dataUrl"] as? String ?? ""
            detectFaceLandmarks(requestId: requestId, dataUrl: dataUrl)
        default:
            rejectNative(requestId: requestId, message: "Unknown action: \(action)")
        }
    }

    // MARK: - Photo Library (PHPickerViewController)

    private func presentPhotoPicker(requestId: String) {
        pendingPhotoRequestId = requestId
        var config = PHPickerConfiguration(photoLibrary: .shared())
        config.selectionLimit = 1
        config.filter = .images
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let requestId = pendingPhotoRequestId else { return }
        pendingPhotoRequestId = nil

        guard let provider = results.first?.itemProvider,
              provider.canLoadObject(ofClass: UIImage.self) else {
            resolveNative(requestId: requestId, payload: nil)
            return
        }

        provider.loadObject(ofClass: UIImage.self) { [weak self] object, error in
            guard let self = self else { return }
            if let error = error {
                DispatchQueue.main.async {
                    self.rejectNative(requestId: requestId, message: error.localizedDescription)
                }
                return
            }
            guard let rawImage = object as? UIImage else {
                DispatchQueue.main.async {
                    self.resolveNative(requestId: requestId, payload: nil)
                }
                return
            }
            let normalized = self.normalizedImage(rawImage, maxDimension: 2048)
            guard let payload = self.encodeImagePayload(normalized, name: "library-photo.jpg") else {
                DispatchQueue.main.async {
                    self.rejectNative(requestId: requestId, message: "Failed to encode image")
                }
                return
            }
            DispatchQueue.main.async {
                self.resolveNative(requestId: requestId, payload: payload)
            }
        }
    }

    // MARK: - Camera (UIImagePickerController)

    private func presentCamera(requestId: String) {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            rejectNative(requestId: requestId, message: "Camera is unavailable on this device. Use Photo Library or Sample Portraits.")
            return
        }
        pendingPhotoRequestId = requestId
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraDevice = .front
        picker.delegate = self
        present(picker, animated: true)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        if let requestId = pendingPhotoRequestId {
            pendingPhotoRequestId = nil
            resolveNative(requestId: requestId, payload: nil)
        }
    }

    func imagePickerController(
        _ picker: UIImagePickerController,
        didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
        picker.dismiss(animated: true)
        guard let requestId = pendingPhotoRequestId else { return }
        pendingPhotoRequestId = nil

        guard let rawImage = (info[.editedImage] ?? info[.originalImage]) as? UIImage else {
            resolveNative(requestId: requestId, payload: nil)
            return
        }
        let normalized = normalizedImage(rawImage, maxDimension: 2048)
        if let payload = encodeImagePayload(normalized, name: "camera-portrait.jpg") {
            resolveNative(requestId: requestId, payload: payload)
        } else {
            rejectNative(requestId: requestId, message: "Failed to encode captured image")
        }
    }

    // MARK: - Save to Photo Library (UIImageWriteToSavedPhotosAlbum)

    private func saveImageToLibrary(requestId: String, dataUrl: String) {
        guard let image = decodeDataUrlImage(dataUrl) else {
            rejectNative(requestId: requestId, message: "Invalid image data")
            return
        }
        let context = SaveCallbackContext(requestId: requestId)
        let pointer = Unmanaged.passRetained(context).toOpaque()
        UIImageWriteToSavedPhotosAlbum(
            image,
            self,
            #selector(handleImageSave(_:didFinishSavingWithError:contextInfo:)),
            pointer
        )
    }

    @objc private func handleImageSave(
        _ image: UIImage,
        didFinishSavingWithError error: Error?,
        contextInfo: UnsafeMutableRawPointer?
    ) {
        guard let contextInfo = contextInfo else { return }
        let context = Unmanaged<SaveCallbackContext>.fromOpaque(contextInfo).takeRetainedValue()
        if let error = error {
            rejectNative(requestId: context.requestId, message: error.localizedDescription)
        } else {
            resolveNative(
                requestId: context.requestId,
                payload: [
                    "saved": true,
                    "platform": "ios",
                    "message": "Saved to Photos"
                ]
            )
        }
    }

    // MARK: - On-Device Apple Vision Face Landmarks & Person Segmentation

    private func detectFaceLandmarks(requestId: String, dataUrl: String) {
        guard let image = decodeDataUrlImage(dataUrl), let cgImage = image.cgImage else {
            resolveNative(requestId: requestId, payload: nil)
            return
        }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let landmarksRequest = VNDetectFaceLandmarksRequest()
            let segRequest = VNGeneratePersonSegmentationRequest()
            segRequest.qualityLevel = .balanced
            segRequest.outputPixelFormat = kCVPixelFormatType_OneComponent8

            let handler = VNImageRequestHandler(cgImage: cgImage, orientation: .up, options: [:])
            do {
                try handler.perform([landmarksRequest, segRequest])
            } catch {
                DispatchQueue.main.async {
                    self.resolveNative(requestId: requestId, payload: nil)
                }
                return
            }

            let personMaskDataUrl: String?
            if let segPixelBuffer = segRequest.results?.first?.pixelBuffer {
                personMaskDataUrl = self.maskPixelBufferToDataUrl(segPixelBuffer)
            } else {
                personMaskDataUrl = nil
            }

            guard let face = landmarksRequest.results?.first else {
                if let maskDataUrl = personMaskDataUrl {
                    let fallbackPayload: [String: Any] = [
                        "boundingBox": [
                            "x": 0.29,
                            "y": 0.21,
                            "width": 0.42,
                            "height": 0.48
                        ],
                        "personMaskDataUrl": maskDataUrl
                    ]
                    DispatchQueue.main.async {
                        self.resolveNative(requestId: requestId, payload: fallbackPayload)
                    }
                } else {
                    DispatchQueue.main.async {
                        self.resolveNative(requestId: requestId, payload: nil)
                    }
                }
                return
            }

            let box = face.boundingBox
            var payload: [String: Any] = [
                "boundingBox": [
                    "x": Double(box.origin.x),
                    "y": Double(1.0 - box.origin.y - box.size.height),
                    "width": Double(box.size.width),
                    "height": Double(box.size.height)
                ]
            ]

            func toImageTopLeft(_ pt: CGPoint) -> [String: Double] {
                return [
                    "x": Double(box.origin.x + pt.x * box.size.width),
                    "y": Double(1.0 - (box.origin.y + pt.y * box.size.height))
                ]
            }

            func centroid(of region: VNFaceLandmarkRegion2D?) -> [String: Double]? {
                guard let region = region, region.pointCount > 0 else { return nil }
                let pts = region.normalizedPoints
                var sx: CGFloat = 0
                var sy: CGFloat = 0
                for p in pts {
                    sx += p.x
                    sy += p.y
                }
                let count = CGFloat(region.pointCount)
                return toImageTopLeft(CGPoint(x: sx / count, y: sy / count))
            }

            if let landmarks = face.landmarks {
                if let pt = centroid(of: landmarks.leftEye) {
                    payload["leftEyeCenter"] = pt
                }
                if let pt = centroid(of: landmarks.rightEye) {
                    payload["rightEyeCenter"] = pt
                }
                if let pt = centroid(of: landmarks.nose) {
                    payload["noseTip"] = pt
                }
                if let outerLips = landmarks.outerLips, outerLips.pointCount > 0 {
                    payload["mouthCenter"] = centroid(of: outerLips)
                    let pts = outerLips.normalizedPoints
                    if let minPt = pts.min(by: { $0.x < $1.x }) {
                        payload["leftMouthCorner"] = toImageTopLeft(minPt)
                    }
                    if let maxPt = pts.max(by: { $0.x < $1.x }) {
                        payload["rightMouthCorner"] = toImageTopLeft(maxPt)
                    }
                }
                if let contour = landmarks.faceContour, contour.pointCount > 0 {
                    payload["jawContour"] = contour.normalizedPoints.map { toImageTopLeft($0) }
                }
            }

            if let maskDataUrl = personMaskDataUrl {
                payload["personMaskDataUrl"] = maskDataUrl
            }

            DispatchQueue.main.async {
                self.resolveNative(requestId: requestId, payload: payload)
            }
        }
    }

    // MARK: - Helpers

    private func decodeDataUrlImage(_ dataUrl: String) -> UIImage? {
        let base64Part: String
        if let commaIdx = dataUrl.firstIndex(of: ",") {
            base64Part = String(dataUrl[dataUrl.index(after: commaIdx)...])
        } else {
            base64Part = dataUrl
        }
        guard let data = Data(base64Encoded: base64Part, options: .ignoreUnknownCharacters) else {
            return nil
        }
        return UIImage(data: data)
    }

    private func normalizedImage(_ image: UIImage, maxDimension: CGFloat) -> UIImage {
        let size = image.size
        let scale = min(1.0, maxDimension / max(size.width, size.height))
        let targetSize = CGSize(width: round(size.width * scale), height: round(size.height * scale))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
        return renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: targetSize))
        }
    }

    private func encodeImagePayload(_ image: UIImage, name: String) -> [String: Any]? {
        guard let jpeg = image.jpegData(compressionQuality: 0.92) else { return nil }
        let b64 = jpeg.base64EncodedString()
        return [
            "dataUrl": "data:image/jpeg;base64,\(b64)",
            "width": Int(image.size.width),
            "height": Int(image.size.height),
            "name": name
        ]
    }

    private func maskPixelBufferToDataUrl(_ pixelBuffer: CVPixelBuffer) -> String? {
        let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
        let context = CIContext()
        guard let cgImage = context.createCGImage(ciImage, from: ciImage.extent) else { return nil }
        let uiImage = UIImage(cgImage: cgImage)
        guard let png = uiImage.pngData() else { return nil }
        return "data:image/png;base64,\(png.base64EncodedString())"
    }

    private func resolveNative(requestId: String, payload: Any?) {
        let jsonString: String
        if let payload = payload,
           JSONSerialization.isValidJSONObject(payload),
           let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let str = String(data: data, encoding: .utf8) {
            jsonString = str
        } else {
            jsonString = "null"
        }
        let escapedId = requestId.replacingOccurrences(of: "\"", with: "\\\"")
        let js = "window.__localFaceResolve && window.__localFaceResolve(\"\(escapedId)\", \(jsonString));"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    private func rejectNative(requestId: String, message: String) {
        let escapedId = requestId.replacingOccurrences(of: "\"", with: "\\\"")
        let escapedMsg = message
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: " ")
        let js = "window.__localFaceReject && window.__localFaceReject(\"\(escapedId)\", \"\(escapedMsg)\");"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }
}
