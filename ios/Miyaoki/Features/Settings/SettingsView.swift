import SwiftUI

/// 設定：テーマカラー / 学習ルール / 通知 / AI / サーバーURL（Form ネイティブ）。
/// 保存は /api/settings に一括 POST。llm_key は入力したときだけ送る（空 = 保持）。
struct SettingsView: View {
    var initial: PublicSettings?
    var learningDefaults: LearningDefaults?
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
    @State private var modelOptions: [String] = []
    @State private var loadingModels = false
    @State private var showResetConfirm = false

    private var theme: AppTheme { themeStore.theme }

    private let themeOptions: [(String, String)] = [
        ("", "既定"), ("violet", "紫"), ("green", "緑"),
        ("rose", "ローズ"), ("orange", "オレンジ"), ("cyan", "シアン"),
    ]

    var body: some View {
        VStack(spacing: 0) {
                        Form {
                Section("AI（質問・修正）") {
                    LabeledContent("API URL") {
                        TextField("http://127.0.0.1:3425/v1", text: $llmURLText)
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
                    LabeledContent("モデル") {
                        HStack(spacing: 8) {
                            if modelOptions.isEmpty {
                                TextField("モデル名", text: $llmModelText)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled(true)
                                    .multilineTextAlignment(.trailing)
                            } else {
                                Picker("モデル", selection: $llmModelText) {
                                    ForEach(modelOptions, id: \.self) { name in
                                        Text(name).tag(name)
                                    }
                                }
                                .pickerStyle(.menu)
                                .labelsHidden()
                            }
                            Button("更新") { Task { await fetchModels() } }
                                .disabled(loadingModels)
                        }
                    }
                    Text("AI への質問や詞句の修正に使う OpenAI 互換端点。URL とキーを入れ替えたら「更新」でその端点のモデルを読み込み直します。空欄なら既定の端点を使います。キーは保存されても表示されません。空欄のまま保存すると現在の設定を保持します。")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                }

                Section("テーマカラー") {
                    HStack(spacing: 6) {
                        ForEach(themeOptions, id: \.0) { name, label in
                            swatch(name: name, label: label)
                        }
                        Spacer(minLength: 0)
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 12, bottom: 8, trailing: 12))
                }

                Section("通知") {
                    Toggle("学習の残りのリマインダー", isOn: $notifyEnabled)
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

                Section("学習ルール") {
                    numberRow(label: "1 日の新規の上限", text: $newPerDayText, keyboard: .numberPad)
                    numberRow(label: "1 日の復習の上限", text: $reviewCapText, keyboard: .numberPad)
                    numberRow(label: "1 セットの枚数", text: $sessionSizeText, keyboard: .numberPad)
                    numberRow(label: "目標記憶率（%）", text: $retentionText, keyboard: .decimalPad)
                    Text("上限は保護のための仕組みです。新規カードは最初の数回の間隔が短いので、上限がないと初回に全単語が期限切れになってしまいます。いつでも変更できます。切り替わり時刻より前に学習した分は前日扱いになります。")
                        .font(.system(size: 13))
                        .foregroundStyle(theme.dim(scheme))
                    numberRow(label: "1 日の切り替わり", text: $dayStartText, keyboard: .numberPad)
                    Button("学習ルールを既定に戻す") { showResetConfirm = true }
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
            .scrollEdgeEffectStyle(.soft, for: .top)
            .scrollContentBackground(.hidden)
            .background(theme.bg(scheme).ignoresSafeArea())
        .subTopBar(title: "設定")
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
            .alert("学習ルールを既定に戻しますか？", isPresented: $showResetConfirm) {
                Button("キャンセル", role: .cancel) {}
                Button("既定に戻す") { resetRules() }
            } message: {
                let d = resolvedDefaults
                Text("新規 \(d.newPerDay) 枚・復習 \(d.reviewCap) 枚・1 セット \(d.sessionSize) 枚・目標記憶率 \(d.desiredRetention)・切り替わり \(d.dayStartHour) 時に戻します。")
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
        if let m = s.llmModel, !m.isEmpty { modelOptions = [m] }
    }

    private var resolvedDefaults: LearningDefaults {
        learningDefaults ?? LearningDefaults(newPerDay: 20, reviewCap: 200, sessionSize: 15, desiredRetention: 0.9, dayStartHour: 4)
    }

    private func resetRules() {
        let d = resolvedDefaults
        newPerDayText = String(d.newPerDay)
        reviewCapText = String(d.reviewCap)
        sessionSizeText = String(d.sessionSize)
        retentionText = String(format: "%.0f", d.desiredRetention * 100)
        dayStartText = String(d.dayStartHour)
        Task { await save(popAfter: false) }
    }

    private func fetchModels() async {
        guard !loadingModels else { return }
        loadingModels = true
        defer { loadingModels = false }
        let url = llmURLText.trimmingCharacters(in: .whitespaces)
        do {
            let resp: LlmModelsResponse = try await APIClient.post("/api/llm/models", body: LlmModelsRequest(
                url: url.isEmpty ? nil : url,
                key: llmKeyText.isEmpty ? nil : llmKeyText))
            modelOptions = resp.models
            if resp.models.isEmpty {
                errorMessage = "モデル一覧を取得できませんでした"
            } else if !llmModelText.isEmpty, !resp.models.contains(llmModelText) {
                modelOptions.insert(llmModelText, at: 0)   // 保存済みモデルが一覧に無い場合も保持（web と同じ）
            }
        } catch {
            errorMessage = (error as? APIError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func save(popAfter: Bool = true) async {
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
            if popAfter { onBack() }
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
