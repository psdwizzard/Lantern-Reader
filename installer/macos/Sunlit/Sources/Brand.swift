import SwiftUI
import AppKit
import CoreText

/// Brand tokens, "Bookcloth" identity, dark (forest) theme.
/// Source of truth: extension/ui/tokens.css. Keep these hex values in sync with it.
enum Hex {
    static let ink: UInt32 = 0x1F3A2E          // forest; also the app background
    static let surface: UInt32 = 0x24443A
    static let surface2: UInt32 = 0x2B4F43
    static let surface3: UInt32 = 0x33594C
    static let border: UInt32 = 0x3D6355        // decorative only
    static let borderStrong: UInt32 = 0x8DA99A
    static let text: UInt32 = 0xFBF7EF          // also "paper"
    static let text2: UInt32 = 0xDDE4DB
    static let text3: UInt32 = 0xBCCAC1
    static let accent: UInt32 = 0xF2A07B        // the sun (peach)
    static let accentHover: UInt32 = 0xF5B393
    static let accentPress: UInt32 = 0xEC9068
    static let onAccent: UInt32 = 0x1F3A2E
    static let accentText: UInt32 = 0xF7B99B
    static let ok: UInt32 = 0xA3E2BF
    static let warn: UInt32 = 0xFFD27A
    static let danger: UInt32 = 0xFFB3A6
    static let onDanger: UInt32 = 0x1F3A2E
    static let focus: UInt32 = 0x8CCBFF
    // Light paper (DMG art, on-paper tile)
    static let paper: UInt32 = 0xFBF7EF
    static let forest: UInt32 = 0x1F3A2E
    static let quietInk: UInt32 = 0x4E5E55
    static let terracotta: UInt32 = 0x9C4A2A
}

enum Brand {
    static let ink = Color(hex: Hex.ink)
    static let surface = Color(hex: Hex.surface)
    static let surface2 = Color(hex: Hex.surface2)
    static let surface3 = Color(hex: Hex.surface3)
    static let border = Color(hex: Hex.border)
    static let borderStrong = Color(hex: Hex.borderStrong)
    static let text = Color(hex: Hex.text)
    static let text2 = Color(hex: Hex.text2)
    static let text3 = Color(hex: Hex.text3)
    static let accent = Color(hex: Hex.accent)
    static let accentHover = Color(hex: Hex.accentHover)
    static let accentPress = Color(hex: Hex.accentPress)
    static let onAccent = Color(hex: Hex.onAccent)
    static let accentText = Color(hex: Hex.accentText)
    static let accentWash = Color(hex: Hex.accent).opacity(0.14)
    static let ok = Color(hex: Hex.ok)
    static let warn = Color(hex: Hex.warn)
    static let danger = Color(hex: Hex.danger)
    static let onDanger = Color(hex: Hex.onDanger)
    static let focus = Color(hex: Hex.focus)
    static let paper = Color(hex: Hex.paper)
    static let forest = Color(hex: Hex.forest)
    static let quietInk = Color(hex: Hex.quietInk)
    static let terracotta = Color(hex: Hex.terracotta)

    /// Atkinson Hyperlegible for all UI and body text. It ships Regular and Bold only,
    /// so semibold and heavier map to Bold.
    static func font(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        guard fontsRegistered else { return .system(size: size, weight: weight) }
        let bold = [Font.Weight.semibold, .bold, .heavy, .black].contains(weight)
        return Font.custom(bold ? "AtkinsonHyperlegible-Bold" : "AtkinsonHyperlegible-Regular", size: size)
    }

    /// Young Serif: only for the "Sunlit" wordmark and big headings.
    static func display(_ size: CGFloat) -> Font {
        displayRegistered ? Font.custom("YoungSerif-Regular", size: size) : .system(size: size, weight: .semibold, design: .serif)
    }

    private(set) static var fontsRegistered = false
    private(set) static var displayRegistered = false
    static func registerFonts() {
        guard !fontsRegistered else { return }
        let dir = Bundle.main.resourceURL?.appendingPathComponent("fonts")
        let urls = ((try? FileManager.default.contentsOfDirectory(at: dir ?? URL(fileURLWithPath: "/nonexistent"), includingPropertiesForKeys: nil)) ?? [])
            .filter { ["ttf", "otf"].contains($0.pathExtension) }
        for u in urls { CTFontManagerRegisterFontsForURL(u as CFURL, .process, nil) }
        fontsRegistered = NSFont(name: "AtkinsonHyperlegible-Regular", size: 12) != nil
            && NSFont(name: "AtkinsonHyperlegible-Bold", size: 12) != nil
        displayRegistered = NSFont(name: "YoungSerif-Regular", size: 12) != nil
    }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255,
                  blue: Double(hex & 0xFF) / 255, opacity: opacity)
    }
}

extension NSColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

// MARK: - The mark: a sun at rest on two lines of text (100-unit grid, y down)

enum SunlitArt {
    /// tile: forest app tile. paperTile: paper tile with forest rules.
    /// markLit / markDim: the mark alone, for the forest UI (dim = outlined sun, quiet rules).
    /// menuLit / menuDim: monochrome template for the menu bar (filled vs outlined sun).
    enum Style { case tile, paperTile, markLit, markDim, menuLit, menuDim }

    /// Draws into `rect` of a flipped (y-down) context. `small` = heavier strokes for 32 px and below.
    static func draw(_ style: Style, in ctx: CGContext, rect: CGRect, small: Bool? = nil) {
        if style == .menuLit || style == .menuDim { drawMenu(lit: style == .menuLit, in: ctx, rect: rect); return }
        let small = small ?? (max(rect.width, rect.height) <= 32)
        ctx.saveGState()
        let tiled = style == .tile || style == .paperTile
        // Tiles use the whole 0..100 grid; the bare mark is cropped to its own bounds (x 16.5..83.5).
        let view = tiled ? CGRect(x: 0, y: 0, width: 100, height: 100) : CGRect(x: 16, y: 23.75, width: 68, height: 68)
        ctx.translateBy(x: rect.minX, y: rect.minY)
        ctx.scaleBy(x: rect.width / view.width, y: rect.height / view.height)
        ctx.translateBy(x: -view.minX, y: -view.minY)

        let sun: CGColor, rules: CGColor
        var outlineSun = false
        switch style {
        case .tile:
            ctx.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 100, height: 100), cornerWidth: 23, cornerHeight: 23, transform: nil))
            ctx.setFillColor(NSColor(hex: Hex.forest).cgColor); ctx.fillPath()
            sun = NSColor(hex: Hex.accent).cgColor; rules = NSColor(hex: Hex.paper).cgColor
        case .paperTile:
            ctx.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 100, height: 100), cornerWidth: 23, cornerHeight: 23, transform: nil))
            ctx.setFillColor(NSColor(hex: Hex.paper).cgColor); ctx.fillPath()
            sun = NSColor(hex: Hex.accent).cgColor; rules = NSColor(hex: Hex.forest).cgColor
        case .markLit:
            sun = NSColor(hex: Hex.accent).cgColor; rules = NSColor(hex: Hex.paper).cgColor
        default: // .markDim
            sun = NSColor(hex: Hex.borderStrong).cgColor; rules = NSColor(hex: Hex.borderStrong).cgColor
            outlineSun = true
        }

        let w: CGFloat = small ? 9 : 7
        if outlineSun {
            // Stroke inside the half-disc so the outline keeps the sun's exact silhouette.
            let sw: CGFloat = small ? 7 : 5
            let r = 23 - sw / 2
            let p = CGMutablePath()
            p.move(to: CGPoint(x: 50 - r, y: 55 - sw / 2))
            p.addArc(center: CGPoint(x: 50, y: 55 - sw / 2), radius: r, startAngle: .pi, endAngle: 0, clockwise: false)
            p.closeSubpath()
            ctx.addPath(p); ctx.setStrokeColor(sun); ctx.setLineWidth(sw); ctx.setLineJoin(.round); ctx.strokePath()
        } else {
            ctx.addPath(halfSun()); ctx.setFillColor(sun); ctx.fillPath()
        }
        ctx.setStrokeColor(rules); ctx.setLineWidth(w); ctx.setLineCap(.round)
        ctx.move(to: CGPoint(x: 20, y: 66)); ctx.addLine(to: CGPoint(x: 80, y: 66))
        ctx.move(to: CGPoint(x: 20, y: 80)); ctx.addLine(to: CGPoint(x: small ? 58 : 62, y: 80))
        ctx.strokePath()
        ctx.restoreGState()
    }

    /// `M27,55 A23,23 0 0 1 73,55 Z`
    private static func halfSun() -> CGPath {
        let p = CGMutablePath()
        p.move(to: CGPoint(x: 27, y: 55))
        // y-down grid: angles run clockwise on screen, so pi → 0 through the top is "clockwise: false".
        p.addArc(center: CGPoint(x: 50, y: 55), radius: 23, startAngle: .pi, endAngle: 0, clockwise: false)
        p.closeSubpath()
        return p
    }

    /// Menu-bar glyph, drawn on an 18-pt grid so every edge lands on whole pixels at @1x and @2x.
    /// Running = filled sun, stopped = outlined sun. Black only: AppKit tints the template.
    private static func drawMenu(lit: Bool, in ctx: CGContext, rect: CGRect) {
        ctx.saveGState()
        ctx.translateBy(x: rect.minX, y: rect.minY)
        ctx.scaleBy(x: rect.width / 18, y: rect.height / 18)
        let black = NSColor.black.cgColor
        // Content spans y 2..16 so it sits centred in the 18-pt box.
        let cx: CGFloat = 9, base: CGFloat = 8, r: CGFloat = 6
        let sun = CGMutablePath()
        sun.move(to: CGPoint(x: cx - r, y: base))
        sun.addArc(center: CGPoint(x: cx, y: base), radius: r, startAngle: .pi, endAngle: 0, clockwise: false)
        sun.closeSubpath()
        ctx.addPath(sun); ctx.setFillColor(black); ctx.fillPath()
        if !lit {
            // Outline = the same sun with a 2-pt wall: punch out a concentric r-2 disc above y = base-2.
            // 2 pt keeps the flat bottom edge on whole pixels at @1x.
            ctx.saveGState()
            ctx.clip(to: CGRect(x: 0, y: 0, width: 18, height: base - 2))
            ctx.setBlendMode(.clear)
            ctx.fillEllipse(in: CGRect(x: cx - (r - 2), y: base - (r - 2), width: 2 * (r - 2), height: 2 * (r - 2)))
            ctx.restoreGState()
        }
        // Rules: 2 pt thick, centred on whole points (10..12 and 14..16 at @1x), round caps.
        ctx.setStrokeColor(black); ctx.setLineWidth(2); ctx.setLineCap(.round)
        ctx.move(to: CGPoint(x: 2, y: 11)); ctx.addLine(to: CGPoint(x: 16, y: 11))
        ctx.move(to: CGPoint(x: 2, y: 15)); ctx.addLine(to: CGPoint(x: 11, y: 15))
        ctx.strokePath()
        ctx.restoreGState()
    }

    /// 16-px tile, hand-placed on whole pixels: scaling the 100-unit mark this small blurs the two rules into one.
    private static func drawTile16(_ style: Style, in ctx: CGContext) {
        let paper = style == .paperTile
        ctx.addPath(CGPath(roundedRect: CGRect(x: 1, y: 1, width: 14, height: 14), cornerWidth: 3.5, cornerHeight: 3.5, transform: nil))
        ctx.setFillColor(NSColor(hex: paper ? Hex.paper : Hex.forest).cgColor); ctx.fillPath()
        let sun = CGMutablePath()
        sun.move(to: CGPoint(x: 4, y: 7))
        sun.addArc(center: CGPoint(x: 8, y: 7), radius: 4, startAngle: .pi, endAngle: 0, clockwise: false)
        sun.closeSubpath()
        ctx.addPath(sun); ctx.setFillColor(NSColor(hex: Hex.accent).cgColor); ctx.fillPath()
        ctx.setFillColor(NSColor(hex: paper ? Hex.forest : Hex.paper).cgColor)
        ctx.fill(CGRect(x: 3, y: 8, width: 10, height: 2))   // long rule, rows 8-9
        ctx.fill(CGRect(x: 3, y: 11, width: 7, height: 2))   // short rule, rows 11-12
    }

    static func image(_ style: Style, size: CGFloat) -> NSImage {
        let img = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            draw(style, in: ctx, rect: rect)
            return true
        }
        img.isTemplate = style == .menuLit || style == .menuDim
        return img
    }

    /// Exact-pixel PNG (for the .icns, review shots and the DMG art).
    static func png(_ style: Style, pixels: Int) -> Data? {
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
                                         samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                         bytesPerRow: 0, bitsPerPixel: 0),
              let gc = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
        let ctx = gc.cgContext
        ctx.translateBy(x: 0, y: CGFloat(pixels)); ctx.scaleBy(x: 1, y: -1)
        // macOS icon grid: the tile sits inside ~80% of the canvas, leaving room for a soft drop shadow.
        let tile = style == .tile || style == .paperTile
        let inset = tile ? CGFloat(pixels) * 0.1 : 0
        if tile && pixels >= 64 {
            ctx.setShadow(offset: CGSize(width: 0, height: CGFloat(pixels) * 0.01), blur: CGFloat(pixels) * 0.02,
                          color: NSColor(white: 0, alpha: 0.28).cgColor)
        }
        if tile && pixels == 16 {
            drawTile16(style, in: ctx)
        } else {
            let inset = tile ? (pixels <= 32 ? CGFloat(pixels) / 16 : inset) : 0
            draw(style, in: ctx, rect: CGRect(x: inset, y: inset, width: CGFloat(pixels) - 2 * inset, height: CGFloat(pixels) - 2 * inset),
                 small: pixels <= 32)
        }
        return rep.representation(using: .png, properties: [:])
    }
}

/// The mark as a SwiftUI view. Lit = peach sun; dim = outlined sun in quiet green.
struct SunlitView: View {
    var lit = true
    var size: CGFloat = 96

    var body: some View {
        ZStack {
            Image(nsImage: SunlitArt.image(.markDim, size: size)).resizable().opacity(lit ? 0 : 1)
            Image(nsImage: SunlitArt.image(.markLit, size: size)).resizable().opacity(lit ? 1 : 0)
        }
        .frame(width: size, height: size)
        .animation(.easeInOut(duration: 0.6), value: lit)
        .accessibilityHidden(true)
    }
}

// MARK: - Controls

struct PrimaryButtonStyle: ButtonStyle {
    var large = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Brand.font(large ? 20 : 18, .semibold))
            .padding(.horizontal, large ? 32 : 24)
            .frame(minHeight: large ? 64 : 48)
            .foregroundStyle(enabled ? Brand.onAccent : Brand.text3)
            .background(RoundedRectangle(cornerRadius: large ? 16 : 12, style: .continuous)
                .fill(!enabled ? Brand.surface2 : configuration.isPressed ? Brand.accentPress : Brand.accent))
            .overlay(RoundedRectangle(cornerRadius: large ? 16 : 12, style: .continuous)
                .strokeBorder(enabled ? Color.clear : Brand.borderStrong, lineWidth: 1.5))
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
            .contentShape(Rectangle())
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Brand.font(17, .semibold))
            .foregroundStyle(Brand.text)
            .padding(.horizontal, 20)
            .frame(minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(configuration.isPressed ? Brand.surface3 : Brand.surface2))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Brand.borderStrong, lineWidth: 1.5))
            .opacity(enabled ? 1 : 0.45)
            .contentShape(Rectangle())
    }
}

struct LinkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Brand.font(16, .medium))
            .foregroundStyle(configuration.isPressed ? Brand.accent : Brand.accentText)
            .underline()
            .contentShape(Rectangle())
    }
}

/// Flat forest page, as on every Sunlit page. No glow.
struct BrandBackground: View {
    var body: some View { Brand.ink.ignoresSafeArea() }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 12) { content }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Brand.surface))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Brand.border, lineWidth: 1))
    }
}

struct Notice: View {
    enum Kind { case ok, warn, danger }
    var kind: Kind
    var title: String
    var message: String
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: kind == .ok ? "checkmark.circle.fill" : kind == .warn ? "exclamationmark.circle.fill" : "xmark.octagon.fill")
                .font(.system(size: 20, weight: .semibold))
                .foregroundStyle(color)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(Brand.font(17, .semibold)).foregroundStyle(Brand.text)
                Text(message).font(Brand.font(15)).foregroundStyle(Brand.text2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(color.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(color.opacity(0.5), lineWidth: 1))
        .accessibilityElement(children: .combine)
    }
    var color: Color { kind == .ok ? Brand.ok : kind == .warn ? Brand.warn : Brand.danger }
}
