import Foundation

/// /api/home 返回（只取试点需要的字段；activity 等大字段不解，JSONDecoder 忽略多余键）
struct HomeInfo: Codable, Equatable {
    var due: Int
    var newLeft: Int
    var reviewLeft: Int?
    var newToday: Int?
    var reviewsToday: Int?
    var activityEnd: String
    var settings: PublicSettings

    enum CodingKeys: String, CodingKey {
        case due, settings
        case newLeft = "new_left"
        case reviewLeft = "review_left"
        case newToday = "new_today"
        case reviewsToday = "reviews_today"
        case activityEnd = "activity_end"
    }
}

struct PublicSettings: Codable, Equatable {
    var sessionSize: Int
    var dayStartHour: Int?
    var theme: String?

    enum CodingKeys: String, CodingKey {
        case dayStartHour = "day_start_hour"
        case sessionSize = "session_size"
        case theme
    }
}

struct SessionResponse: Codable, Equatable {
    var cards: [WordCard]
    var dueLeft: Int?

    enum CodingKeys: String, CodingKey {
        case cards
        case dueLeft = "due_left"
    }
}

struct ReviewRequest: Codable {
    var identifier: String
    var rating: Int
    var mode: String
    var durationMs: Int?
    var answer: String?

    enum CodingKeys: String, CodingKey {
        case identifier, rating, mode, answer
        case durationMs = "duration_ms"
    }
}

struct ReviewResponse: Codable {
    var due: String?
    var intervalDays: Int?

    enum CodingKeys: String, CodingKey {
        case due
        case intervalDays = "interval_days"
    }
}

struct IdentifierRequest: Codable {
    var identifier: String
}

struct ArchiveRequest: Codable {
    var archived: Bool
}

struct OkResponse: Codable {
    var ok: Bool?
}
