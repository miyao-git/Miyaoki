import Foundation

/// /api/session 与 /api/word/{id} 返回的一张卡（形状以 server.py card_payload 为准）。
/// 字段容忍缺省：本地临时库与 VPS 库的 extras/examples 形状可能旧于线上。
struct WordCard: Codable, Identifiable, Equatable {
    var identifier: String
    var headline: String?
    var primaryForm: String
    var reading: String?
    var altReadings: [AltReading] = []
    var forms: [String] = []
    var ruby: [RubySegment] = []
    var hasKanji: Bool = false
    var audio: String?
    var examples: [Example] = []
    var jpnDefs: [JpnDef] = []
    var senses: [Sense] = []
    var extras: Extras?
    var freqRank: Int?
    var jlpt: String?
    var mode: String
    var isNew: Bool = false
    var reps: Int = 0
    var archived: Bool = false
    var hint: String?
    var weak: WeakInfo?

    var id: String { identifier }

    /// 显示用读音：纯假名词的 reading 可能为空时退回表記
    var displayReading: String { reading ?? primaryForm }
    var variantForms: [String] { forms.filter { $0 != primaryForm } }

    enum CodingKeys: String, CodingKey {
        case identifier, headline, reading, forms, ruby, audio, examples, senses, extras, jlpt, mode, reps, hint, weak, archived
        case primaryForm = "primary_form"
        case altReadings = "alt_readings"
        case hasKanji = "has_kanji"
        case jpnDefs = "jpn_defs"
        case freqRank = "freq_rank"
        case isNew = "is_new"
    }

    /// 揭示層（与 web layersOf 同序）：word 必有，其余有内容才出
    var layers: [Layer] {
        var out: [Layer] = [.word]
        if !examples.isEmpty { out.append(.examples) }
        if !jpnDefs.isEmpty { out.append(.jpn) }
        if !senses.isEmpty { out.append(.zh) }
        return out
    }
}

enum Layer: Equatable { case word, examples, jpn, zh }

struct AltReading: Codable, Equatable {
    var r: String
    var audio: String?
}

struct RubySegment: Codable, Equatable {
    var t: String
    var r: String?
}

struct Example: Codable, Equatable {
    var ja: String
    var audio: String?
    var matched: String?
}

struct Token: Codable, Equatable {
    var text: String
    var reading: String?
    var word: String?
}

struct JpnDef: Codable, Equatable {
    var source: String?
    var text: String
    var tokens: [Token]?
}

struct Sense: Codable, Equatable {
    var pos: [String]?
    var zh: [String]?
    var note: String?
}

struct WeakInfo: Codable, Equatable {
    var bad: Int?
    var n: Int?
    var byMode: [String: Int]?
    var dir: String?
    var confusions: [Confusion]?
    var hook: String?

    enum CodingKeys: String, CodingKey {
        case bad, n, dir, confusions, hook
        case byMode = "by_mode"
    }
}

struct Confusion: Codable, Equatable {
    var word: String
    var hint: String
}

/// extras 里 web 端「もっと見る」用到的四块；缺哪块哪块不渲染
struct Extras: Codable, Equatable {
    var variantNote: VariantNote?
    var verbPairs: [VerbPair]?
    var relations: Relations?
    var contrast: [ContrastItem]?

    var hasContent: Bool {
        variantNote != nil || (verbPairs?.isEmpty == false) || relations != nil || (contrast?.isEmpty == false)
    }

    enum CodingKeys: String, CodingKey {
        case variantNote = "variant_note"
        case verbPairs = "verb_pairs"
        case relations, contrast
    }
}

struct VariantNote: Codable, Equatable {
    var forms: [VariantForm]?
    var recommend: String?
}

struct VariantForm: Codable, Equatable {
    var form: String
    var note: String?
}

struct VerbPair: Codable, Equatable {
    var viDisplay: String?
    var vtDisplay: String?
    var viExample: String?
    var vtExample: String?
    var note: String?

    enum CodingKeys: String, CodingKey {
        case viDisplay = "vi_display"
        case vtDisplay = "vt_display"
        case viExample = "vi_example"
        case vtExample = "vt_example"
        case note
    }
}

struct Relations: Codable, Equatable {
    var items: [RelationItem]?
    var summary: String?
}

struct RelationItem: Codable, Equatable {
    var word: String
    var reading: String?
    var formality: String?
    var note: String?
}

struct ContrastItem: Codable, Equatable {
    var cn: String?
    var ja: String?
    var reading: String?
    var register: String?
    var note: String?
    var collocation: String?
}
