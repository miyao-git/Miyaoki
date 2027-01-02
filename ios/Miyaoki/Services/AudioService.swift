import AVFoundation
import Combine
import Foundation

/// 单词/例句音频：下载后缓存 Data 用 AVAudioPlayer 播放。
/// 序列播放与 web 端一致：每条在尾音结束前 0.22s 切下一条；手动播放打断序列。
@MainActor
final class AudioService: ObservableObject {
    static let shared = AudioService()
    private init() {}

    private var player: AVAudioPlayer?
    private var sequenceToken = 0
    private var advanceTimer: Timer?
    private var cache: [String: Data] = [:]
    private var cacheOrder: [String] = []

    /// 当前正在播的音频路径（给播放按钮一个说了算的反馈；不做声波动画）
    @Published private(set) var playingPath: String?

    func play(path: String?) {
        guard let url = APIClient.absoluteURL(forServerPath: path) else { return }
        sequenceToken += 1
        stopTimer()
        Task { await playURL(url, cacheKey: url.absoluteString) }
    }

    func playSequence(paths: [String?]) {
        let urls = paths.compactMap { APIClient.absoluteURL(forServerPath: $0) }
        guard !urls.isEmpty else { return }
        sequenceToken += 1
        let token = sequenceToken
        stopTimer()
        Task { await playURLs(urls, token: token, index: 0) }
    }

    func stop() {
        sequenceToken += 1
        stopTimer()
        player?.stop()
        player = nil
        playingPath = nil
    }

    /// 预取当前卡音频（单词+異読+例句），揭示时不用等网络；缓存上限与 web 端一致（16 条）
    func preload(paths: [String?]) {
        for path in paths {
            guard let url = APIClient.absoluteURL(forServerPath: path) else { continue }
            let key = url.absoluteString
            if cache[key] == nil {
                Task { _ = await data(for: url, key: key) }
            }
        }
    }

    private func playURL(_ url: URL, cacheKey: String) async {
        guard let data = await data(for: url, key: cacheKey),
              let p = try? AVAudioPlayer(data: data) else { return }
        p.prepareToPlay()
        player = p
        playingPath = cacheKey
        p.play()
    }

    private func playURLs(_ urls: [URL], token: Int, index: Int) async {
        guard token == sequenceToken else { return }
        guard index < urls.count else {
            playingPath = nil
            return
        }
        let url = urls[index]
        guard let data = await data(for: url, key: url.absoluteString),
              token == sequenceToken,
              let p = try? AVAudioPlayer(data: data) else {
            await playURLs(urls, token: token, index: index + 1)
            return
        }
        p.prepareToPlay()
        player = p
        playingPath = url.absoluteString
        p.play()
        let advanceAfter = max(0.05, p.duration - 0.22)
        stopTimer()
        advanceTimer = Timer.scheduledTimer(withTimeInterval: advanceAfter, repeats: false) { [weak self] _ in
            Task { await self?.playURLs(urls, token: token, index: index + 1) }
        }
    }

    private func stopTimer() {
        advanceTimer?.invalidate()
        advanceTimer = nil
    }

    private func data(for url: URL, key: String) async -> Data? {
        if let hit = cache[key] { return hit }
        guard let (data, resp) = try? await URLSession.shared.data(from: url),
              (resp as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false else {
            return nil
        }
        cache[key] = data
        cacheOrder.append(key)
        if cacheOrder.count > 16 {
            let evict = cacheOrder.removeFirst()
            cache[evict] = nil
        }
        return data
    }
}
