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
    var totalWords: Int?
    var learned: Int?
    var activeDays: Int?
    var ratingCounts: [String: Int]?
    var activity: [HeatPoint]?
    var learningDefaults: LearningDefaults?

    enum CodingKeys: String, CodingKey {
        case due, settings, learned, activity
        case learningDefaults = "learning_defaults"
        case newLeft = "new_left"
        case reviewLeft = "review_left"
        case newToday = "new_today"
        case reviewsToday = "reviews_today"
        case activityEnd = "activity_end"
        case totalWords = "total_words"
        case activeDays = "active_days"
        case ratingCounts = "rating_counts"
    }
}

/// /api/home の learning_defaults（設定ページの「既定に戻す」用、web と同じくサーバー由来）
struct LearningDefaults: Codable, Equatable {
    var newPerDay: Int
    var reviewCap: Int
    var sessionSize: Int
    var desiredRetention: Double
    var dayStartHour: Int

    enum CodingKeys: String, CodingKey {
        case newPerDay = "new_per_day"
        case reviewCap = "review_cap"
        case sessionSize = "session_size"
        case desiredRetention = "desired_retention"
        case dayStartHour = "day_start_hour"
    }
}

struct PublicSettings: Codable, Equatable {
    var sessionSize: Int
    var dayStartHour: Int?
    var theme: String?
    var newPerDay: Int?
    var reviewCap: Int?
    var desiredRetention: Double?
    var llmUrl: String?
    var llmModel: String?
    var llmKeySet: Bool?
    var notifyEnabled: Bool?
    var notifyTime: String?

    enum CodingKeys: String, CodingKey {
        case theme
        case dayStartHour = "day_start_hour"
        case sessionSize = "session_size"
        case newPerDay = "new_per_day"
        case reviewCap = "review_cap"
        case desiredRetention = "desired_retention"
        case llmUrl = "llm_url"
        case llmModel = "llm_model"
        case llmKeySet = "llm_key_set"
        case notifyEnabled = "notify_enabled"
        case notifyTime = "notify_time"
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
