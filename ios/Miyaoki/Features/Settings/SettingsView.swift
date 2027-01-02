import SwiftUI

/// 設定：テーマカラー / 学習ルール / 通知 / AI / サーバーURL（Form ネイティブ）。
/// 保存は /api/settings に一括 POST。llm_key は入力したときだけ送る（空 = 保持）。
struct SettingsView: View {
    var initial: PublicSettings?
    var onBack: () -> Void
    var onSaved: (PublicSettings) -> Void

    @Environment(ThemeStore.self) var themeStore
    @Environment(\.colorScheme) var scheme

    @State private var serverURLText = APIClient.baseURLString
    @State private var selectedTheme: String = ""
    @State private var newPerDayText = ""
    @State private var reviewCapText = ""
    @State private var sessionSizeText = ""
    @State private var retentionText = ""
    @State private var dayStartText = ""
    @State private var notifyEnabled = false
    @State private var notifyTimeText = "21:00"
    @State private var llmURLText = ""
    @State private var llmModelText = ""
    @State private var llmKeyText = ""
    @State private var saving = false
    @State private var errorMessage: String?

    private var theme: AppTheme { themeStore.theme }

    private let themeOptions: [(String, String)] = [
        ("", "既定"), ("violet", "紫"), ("green", "緑"),
        ("rose", "ローズ"), ("orange", "オレンジ"), ("cyan", "シアン"),
    ]

    var body: some View {
        VStack(spacing: 0) {
            SubTopBar(title: "設定", onBack: onBack)
            Form {
                Section("テーマカラー") {
                    HStack(spacing: 6) {
                        ForEach(themeOptions, id: \.0) { name, label in
                            swatch(name: name, label: label)
                        }
                        Spacer(minLength: 0)
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
                }

                Section("学習ルール") {
                    numberRow(label: "新規（1日）", text: $newPerDayText, keyboard: .numberPad)
                    numberRow(label: "復習上限（1日）", text: $reviewCapText, keyboard: .numberPad)
                    numberRow(label: "セッション枚数", text: $sessionSizeText, keyboard: .numberPad)
                    numberRow(label: "目安の保持率（%）", text: $retentionText, keyboard: .decimalPad)
                    numberRow(label: "1日の始まり（時）", text: $dayStartText, keyboard: .numberPad)
                }

                Section("通知") {
                    Toggle("毎日のリマインド", isOn: $notifyEnabled)
                    HStack {
                        Text("通知時刻")
                        Spacer()
                        TextField("21:00", text: $notifyTimeText)
                            .keyboardType(.numbersAndPunctuation)
                            .multilineTextAlignment(.trailing)
                            .frame(width: 90)
                            .disabled(!notifyEnabled)
                    }
                    Text("その時刻にまだ復習が残っていれば通知します。")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                }

                Section("AI") {
                    LabeledContent("エンドポイント") {
                        TextField("https://…", text: $llmURLText)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled(true)
                            .multilineTextAlignment(.trailing)
                    }
                    LabeledContent("モデル") {
                        TextField("モデル名", text: $llmModelText)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled(true)
                            .multilineTextAlignment(.trailing)
                    }
                    LabeledContent("API キー") {
                        SecureField(initial?.llmKeySet == true ? "設定済み" : "未設定", text: $llmKeyText)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled(true)
                            .multilineTextAlignment(.trailing)
                    }
                    Text("キーは保存されても表示されません。空欄のまま保存すると現在の設定を保持します。")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                }

                Section("サーバー") {
                    LabeledContent("サーバーURL") {
                        TextField("http://…:8765", text: $serverURLText)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled(true)
                            .keyboardType(.URL)
                            .multilineTextAlignment(.trailing)
                    }
                    Text("既定は http://127.0.0.1:8765（シミュレータ用）。実機では VPS のアドレスを入れてください。保存時に反映されます。")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                }
            }
            .scrollContentBackground(.hidden)
            .background(theme.bg(scheme).ignoresSafeArea())
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button { Task { await save() } } label: {
                        if saving { ProgressView() } else { Text("保存") }
                    }
                    .disabled(saving)
                }
            }
            .onAppear { prefill() }
            .alert("保存できませんでした", isPresented: errorPresented) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(errorMessage ?? "")
            }
        }
        .background(theme.bg(scheme).ignoresSafeArea())
    }

    private var errorPresented: Binding<Bool> {
        Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })
    }

    private func swatch(name: String, label: String) -> some View {
        let selected = selectedTheme == name
        return Button {
            selectedTheme = name
            themeStore.themeName = name // 選んだ時点でプレビュー
        } label: {
            ZStack {
                Circle()
                    .fill(AppTheme(accentName: name).accent(scheme))
                    .frame(width: 36, height: 36)
                if selected {
                    Circle().strokeBorder(theme.fg(scheme), lineWidth: 2)
                        .frame(width: 42, height: 42)
                }
            }
            .frame(width: 44, height: 44)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? [.isSelected] : [])
    }

    private func numberRow(label: String, text: Binding<String>, keyboard: UIKeyboardType) -> some View {
        LabeledContent(label) {
            TextField("", text: text)
                .keyboardType(keyboard)
                .multilineTextAlignment(.trailing)
                .frame(width: 90)
        }
    }

    private func prefill() {
        guard let s = initial else { return }
        selectedTheme = s.theme ?? ""
        newPerDayText = s.newPerDay.map(String.init) ?? ""
        reviewCapText = s.reviewCap.map(String.init) ?? ""
        sessionSizeText = String(s.sessionSize)
        retentionText = s.desiredRetention.map { String(format: "%.0f", $0 * 100) } ?? ""
        dayStartText = s.dayStartHour.map(String.init) ?? ""
        notifyEnabled = s.notifyEnabled ?? false
        notifyTimeText = s.notifyTime ?? "21:00"
        llmURLText = s.llmUrl ?? ""
        llmModelText = s.llmModel ?? ""
    }

    private func save() async {
        guard !saving else { return }
        func intValue(_ text: String) -> Int? { Int(text.trimmingCharacters(in: .whitespaces)) }
        guard let newPerDay = intValue(newPerDayText), (0...500).contains(newPerDay),
              let reviewCap = intValue(reviewCapText), (0...2000).contains(reviewCap),
              let sessionSize = intValue(sessionSizeText), (1...100).contains(sessionSize),
              let retentionPct = Double(retentionText.trimmingCharacters(in: .whitespaces)), (70...98).contains(retentionPct),
              let dayStart = intValue(dayStartText), (0...23).contains(dayStart) else {
            errorMessage = "学習ルールの数値が範囲外です。新規 0–500、復習上限 0–2000、セッション 1–100、保持率 70–98%、開始時刻 0–23 で入力してください。"
            return
        }
        saving = true
        defer { saving = false }
        let body = SettingsRequest(
            newPerDay: newPerDay,
            reviewCap: reviewCap,
            sessionSize: sessionSize,
            desiredRetention: (retentionPct / 100).rounded(toPlaces: 2),
            dayStartHour: dayStart,
            theme: selectedTheme,
            llmUrl: llmURLText.trimmingCharacters(in: .whitespaces),
            llmKey: llmKeyText.isEmpty ? nil : llmKeyText,
            llmModel: llmModelText.trimmingCharacters(in: .whitespaces),
            notifyEnabled: notifyEnabled,
            notifyTime: notifyEnabled ? notifyTimeText.trimmingCharacters(in: .whitespaces) : nil
        )
        do {
            let resp: SettingsResponse = try await APIClient.post("/api/settings", body: body)
            APIClient.setBaseURLString(serverURLText)
            themeStore.themeName = resp.settings.theme ?? selectedTheme
            onSaved(resp.settings)
            onBack()
        } catch {
            errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }
}

private extension Double {
    func rounded(toPlaces places: Int) -> Double {
        let factor = pow(10.0, Double(places))
        return (self * factor).rounded() / factor
    }
}
