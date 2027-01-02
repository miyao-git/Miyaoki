import Foundation
import Observation

struct TypedAnswer: Equatable {
    var raw: String
    var ok: Bool
}

/// 背词页状态机，与 web 端 study.js 的行为一一对应：
/// 五層揭示（只追加）、评分、直前の語に戻る（undo）、操作中归档跳卡、セット完了判定。
@MainActor
@Observable
final class StudyViewModel {
    var cards: [WordCard]
    var index: Int
    var revealedCount: Int = 0
    var done: [(card: WordCard, rating: Int)] = []
    var skipped: Set<Int> = []
    var typed: TypedAnswer?
    var ratingInFlight: Int?
    var isFinished = false
    var errorMessage: String?
    var toastMessage: String?

    private(set) var dueLeft: Int
    let dayKey: String
    private var cardShownAt = Date()
    private var busy = false

    init(progress: StudyProgress, dayKey: String) {
        cards = progress.cards
        index = progress.index
        done = progress.done
        revealedCount = progress.revealedCount
        skipped = progress.skipped
        dueLeft = progress.dueLeft
        self.dayKey = dayKey
    }

    init(cards: [WordCard], dueLeft: Int, dayKey: String) {
        self.cards = cards
        index = 0
        self.dueLeft = dueLeft
        self.dayKey = dayKey
    }

    var current: WordCard? {
        cards.indices.contains(index) ? cards[index] : nil
    }

    var progress: StudyProgress {
        StudyProgress(cards: cards, index: index, done: done,
                      revealedCount: revealedCount, skipped: skipped, dueLeft: dueLeft)
    }

    /// カード表示時：音声プリロードと聴解の自動再生
    func cardDidAppear() {
        guard let c = current else { return }
        preload(c)
        if c.mode == "audio" {
            AudioService.shared.playSequence(paths: [c.audio])
        }
    }

    private func preload(_ c: WordCard) {
        AudioService.shared.preload(paths: [c.audio] + c.altReadings.map(\.audio) + c.examples.map(\.audio))
    }

    /// 次の層を出す。設問は第1タップで見出しに変形し（View 側で revealedCount==0 の間だけ設問を表示）、
    /// 以後の層は下に足されるだけ（既出層は再描画しない。SwiftUI は同じ条件分岐の View を保持する）。
    func nextLayer() {
        guard !isFinished, !busy, let c = current else { return }
        let layers = c.layers
        guard revealedCount < layers.count else { return }
        let key = layers[revealedCount]
        revealedCount += 1
        switch key {
        case .word:
            AudioService.shared.playSequence(paths: wordAudioPaths(c))
        case .examples:
            AudioService.shared.playSequence(paths: c.examples.map(\.audio))
        case .jpn, .zh:
            break
        }
        saveSnapshot()
    }

    func confirmTyped(text: String) {
        guard let c = current else { return }
        let raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { nextLayer(); return }
        let normalized = Self.kata2hira(raw.filter { !$0.isWhitespace })
        let good = ([c.reading] + c.altReadings.map(\.r)).compactMap { $0 }
        typed = TypedAnswer(raw: raw, ok: good.contains(normalized))
        nextLayer()
    }

    func rate(_ rating: Int) {
        guard !busy, ratingInFlight == nil, let c = current, !isFinished else { return }
        busy = true
        ratingInFlight = rating
        let durationMs = Int(Date().timeIntervalSince(cardShownAt) * 1000)
        let answer = typed?.raw
        Task {
            do {
                let _: ReviewResponse = try await APIClient.post("/api/review", body: ReviewRequest(
                    identifier: c.identifier, rating: rating, mode: c.mode,
                    durationMs: durationMs, answer: answer))
            } catch {
                ratingInFlight = nil
                busy = false
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
                return
            }
            ratingInFlight = nil
            busy = false
            typed = nil
            done.append((card: c, rating: rating))
            if done.count == 1 {
                toastMessage = "右スワイプで前の語に戻れます"
            }
            advance()
        }
    }

    /// 直前の評定を取り消して進度を巻き戻す（web の back() と同じ）
    func back() {
        guard !busy, ratingInFlight == nil, let entry = done.last else { return }
        busy = true
        let wasFinished = isFinished
        isFinished = false
        Task {
            do {
                let _: OkResponse = try await APIClient.post("/api/undo-review", body: IdentifierRequest(identifier: entry.card.identifier))
            } catch {
                busy = false
                isFinished = wasFinished
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
                return
            }
            busy = false
            done.removeLast()
            index = cards.firstIndex(where: { $0.identifier == entry.card.identifier }) ?? done.count
            revealedCount = 0
            typed = nil
            cardShownAt = Date()
            if let c = current { preload(c) }
            saveSnapshot()
        }
    }

    func archiveCurrent() {
        guard !busy, let c = current, !isFinished else { return }
        busy = true
        Task {
            do {
                let _: OkResponse = try await APIClient.post(
                    "/api/word/\(c.identifier)/archive", body: ArchiveRequest(archived: true))
            } catch {
                busy = false
                errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
                return
            }
            busy = false
            skipped.insert(index)
            typed = nil
            advance()
        }
    }

    private func advance() {
        index += 1
        while cards.indices.contains(index), skipped.contains(index) {
            index += 1
        }
        revealedCount = 0
        cardShownAt = Date()
        if cards.indices.contains(index) {
            if let c = current { preload(c) }
            saveSnapshot()
        } else {
            isFinished = true
            SessionStore.clear()
        }
    }

    private func saveSnapshot() {
        SessionStore.save(progress, day: dayKey)
    }

    /// AI チャットで現在の単語が修正された後の再取得（題型と hint は今回の出題のものなので保持）
    func refreshCurrentCard(identifier: String) async {
        guard let c = current, c.identifier == identifier else { return }
        do {
            var fresh: WordCard = try await APIClient.get("/api/word/\(identifier)")
            fresh.mode = c.mode
            fresh.hint = c.hint
            cards[index] = fresh
        } catch {
            return // web 版と同じ：失敗しても学習は止めない
        }
    }

    private func wordAudioPaths(_ c: WordCard) -> [String?] {
        [c.audio] + c.altReadings.map(\.audio)
    }

    /// カタカナ→ひらがな（ー は範囲外で変換されない、web の kata2hiraJS と同じ）
    static func kata2hira(_ text: String) -> String {
        String(text.unicodeScalars.map { scalar -> Character in
            let v = scalar.value
            if (0x30A1...0x30F6).contains(v), let s = UnicodeScalar(v - 0x60) {
                return Character(s)
            }
            return Character(scalar)
        })
    }
}
