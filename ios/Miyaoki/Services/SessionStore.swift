import Foundation

/// 学习组的本地快照（对应 web 端 localStorage 的 mk_session_v1）：
/// 杀进程/切后台回来能从同一张卡继续；跨学习日即作废（day 与服务端 activity_end 比对）。
struct SessionSnapshot: Codable {
    var day: String
    var cards: [WordCard]
    var index: Int
    var doneIdentifiers: [String]
    var doneRatings: [Int]
    var revealedCount: Int
    var skipped: [Int]
    var dueLeft: Int

    var doneCount: Int { doneIdentifiers.count }
}

struct StudyProgress {
    var cards: [WordCard]
    var index: Int
    var done: [(card: WordCard, rating: Int)]
    var revealedCount: Int
    var skipped: Set<Int>
    var dueLeft: Int
}

enum SessionStore {
    private static let key = "mk_session_snapshot_v1"

    static func save(_ progress: StudyProgress, day: String) {
        guard progress.index > 0, progress.index < progress.cards.count else {
            clear()
            return
        }
        let snap = SessionSnapshot(
            day: day,
            cards: progress.cards,
            index: progress.index,
            doneIdentifiers: progress.done.map(\.card.identifier),
            doneRatings: progress.done.map(\.rating),
            revealedCount: progress.revealedCount,
            skipped: Array(progress.skipped).sorted(),
            dueLeft: progress.dueLeft
        )
        guard let data = try? JSONEncoder().encode(snap) else { return }
        UserDefaults.standard.set(data, forKey: key)
    }

    static func load(day: String) -> StudyProgress? {
        guard let data = UserDefaults.standard.data(forKey: key),
              let snap = try? JSONDecoder().decode(SessionSnapshot.self, from: data),
              snap.index > 0, snap.index < snap.cards.count,
              snap.day == day else {
            clear()
            return nil
        }
        var done: [(WordCard, Int)] = []
        for (i, ident) in snap.doneIdentifiers.enumerated() {
            guard let card = snap.cards.first(where: { $0.identifier == ident }) else { continue }
            done.append((card, snap.doneRatings.indices.contains(i) ? snap.doneRatings[i] : 3))
        }
        return StudyProgress(
            cards: snap.cards,
            index: snap.index,
            done: done,
            revealedCount: min(snap.revealedCount, snap.cards[snap.index].layers.count),
            skipped: Set(snap.skipped),
            dueLeft: snap.dueLeft
        )
    }

    static func clear() {
        UserDefaults.standard.removeObject(forKey: key)
    }
}
