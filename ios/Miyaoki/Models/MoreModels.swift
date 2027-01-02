import Foundation

// ---------- 単語一覧 /api/words ----------

struct WordListPage: Codable {
    var items: [WordListItem]
    var total: Int
    var counts: [String: Int]
}

struct WordListItem: Codable, Identifiable {
    var identifier: String
    var headline: String?
    var reading: String?
    var primaryForm: String?
    var audio: String?
    var freqRank: Int?
    var jlpt: String?
    var status: String?
    var hasExample: Int?
    var archived: Int?
    var lastRating: Int?
    var reps: Int?

    var id: String { identifier }

    enum CodingKeys: String, CodingKey {
        case identifier, headline, reading, audio, jlpt, status, archived, reps
        case primaryForm = "primary_form"
        case freqRank = "freq_rank"
        case hasExample = "has_example"
        case lastRating = "last_rating"
    }
}

// ---------- 補充待ち /api/pending ----------

struct PendingPage: Codable {
    var items: [PendingItem]
    var total: Int
    var counts: [String: Int]
}

struct PendingItem: Codable, Identifiable {
    var identifier: String
    var headline: String?
    var reading: String?
    var primaryForm: String?
    var audio: String?
    var status: String?
    var hasExample: Int?
    var hasJpnDef: Int?
    var manual: ManualFields?
    var monokakido: String?

    var id: String { identifier }

    enum CodingKeys: String, CodingKey {
        case identifier, headline, reading, audio, status, manual, monokakido
        case primaryForm = "primary_form"
        case hasExample = "has_example"
        case hasJpnDef = "has_jpn_def"
    }
}

/// manual 列的形状与 card_payload 的 manual 一致（senses/jpn_defs/examples）
struct ManualFields: Codable {
    var senses: [Sense]?
    var jpnDefs: [JpnDef]?
    var examples: [Example]?

    var isEmpty: Bool { (senses?.isEmpty ?? true) && (jpnDefs?.isEmpty ?? true) && (examples?.isEmpty ?? true) }

    enum CodingKeys: String, CodingKey {
        case senses, examples
        case jpnDefs = "jpn_defs"
    }
}

struct ManualRequest: Codable {
    var identifier: String
    var senses: [String] = []
    var jpnDefs: [String] = []
    var examples: [String] = []

    enum CodingKeys: String, CodingKey {
        case identifier, senses, examples
        case jpnDefs = "jpn_defs"
    }
}

// ---------- 学習記録 /api/activity ----------

struct ActivityPage: Codable {
    var days: [ActivityDay]
    var total: Int
    var nextOffset: Int

    enum CodingKeys: String, CodingKey {
        case days, total
        case nextOffset = "next_offset"
    }
}

struct ActivityDay: Codable, Identifiable {
    var date: String
    var distinctWords: Int?
    var newWords: Int?
    var existingWords: Int?
    var reviews: Int?
    var byRating: [String: Int]?
    var byMode: [String: Int]?
    var durationMs: Int?
    var durationN: Int?

    var id: String { date }

    enum CodingKeys: String, CodingKey {
        case date, reviews
        case distinctWords = "distinct_words"
        case newWords = "new_words"
        case existingWords = "existing_words"
        case byRating = "by_rating"
        case byMode = "by_mode"
        case durationMs = "duration_ms"
        case durationN = "duration_n"
    }
}

// ---------- AI チャット /api/ask ----------

struct AskRequest: Codable {
    var identifier: String
    var message: String
    var convId: Int?

    enum CodingKeys: String, CodingKey {
        case identifier, message
        case convId = "conv_id"
    }
}

/// NDJSON 一行一个事件；字段按 t 取舍（d=v / tool=calls / tool_start=i+call /
/// tool_done=i+ok+message+sec / phase=name / end=reply+done / err=msg）
struct AskEvent: Decodable {
    var t: String
    var id: Int?
    var v: String?
    var msg: String?
    var reply: String?
    var done: [ToolResult]?
    var calls: [AskCall]?
    var index: Int?
    var call: AskCall?
    var ok: Bool?
    var message: String?
    var sec: Double?
    var name: String?

    enum CodingKeys: String, CodingKey {
        case t, id, v, msg, reply, done, calls, call, ok, message, sec, name
        case index = "i"
    }
}

struct AskCall: Decodable {
    var doAction: String?
    // 動作の引数（web ACTION_LABEL の表示用）：set_reading/add_alt_reading/remove_alt_reading.reading、
    // set_tts_text.text、drop_example.id、add_example.ja
    var reading: String?
    var text: String?
    var id: String?   // サーバー側 DropExampleAction.id は str（Int だと meta 全体の decode が落ちる）
    var ja: String?

    enum CodingKeys: String, CodingKey {
        case doAction = "do", reading, text, id, ja
    }
}

/// POST /api/llm/models（モデル一覧取得、web の「更新」と同じ）
struct LlmModelsRequest: Encodable {
    var url: String?
    var key: String?
}

struct LlmModelsResponse: Decodable {
    var models: [String]
}

struct ToolResult: Decodable {
    var ok: Bool
    var message: String?
    var sec: Double?
}

struct AskHistory: Decodable {
    var convId: Int?
    var messages: [AskMessage]
    var convs: [AskConv]

    enum CodingKeys: String, CodingKey {
        case messages, convs
        case convId = "conv_id"
    }
}

struct AskMessage: Decodable, Identifiable {
    var role: String // user / ai
    var content: String
    var meta: TurnMeta?

    var id: String { role + "|" + content + "|" + String(content.hashValue) }
}

struct TurnMeta: Decodable {
    var thoughtSec: Double?
    var calls: [AskCall]?
    var done: [ToolResult]?
    var audio: Bool?
    var audioSec: Double?
    var totalSec: Double?

    enum CodingKeys: String, CodingKey {
        case calls, done, audio
        case thoughtSec = "thought_sec"
        case audioSec = "audio_sec"
        case totalSec = "total_sec"
    }
}

struct AskConv: Decodable, Identifiable {
    var id: Int
    var createdAt: String?
    var updatedAt: String?
    var snippet: String?

    enum CodingKeys: String, CodingKey {
        case id, snippet
        case createdAt = "created_at"
        case updatedAt = "updated_at"
    }
}

// ---------- 設定 /api/settings ----------

struct SettingsRequest: Codable {
    var newPerDay: Int?
    var reviewCap: Int?
    var sessionSize: Int?
    var desiredRetention: Double?
    var dayStartHour: Int?
    var theme: String?
    var llmUrl: String?
    var llmKey: String? // 空 = 保持现状（只在真输入时传）
    var llmModel: String?
    var notifyEnabled: Bool?
    var notifyTime: String?

    enum CodingKeys: String, CodingKey {
        case theme
        case newPerDay = "new_per_day"
        case reviewCap = "review_cap"
        case sessionSize = "session_size"
        case desiredRetention = "desired_retention"
        case dayStartHour = "day_start_hour"
        case llmUrl = "llm_url"
        case llmKey = "llm_key"
        case llmModel = "llm_model"
        case notifyEnabled = "notify_enabled"
        case notifyTime = "notify_time"
    }
}

struct SettingsResponse: Decodable {
    var settings: PublicSettings
}
