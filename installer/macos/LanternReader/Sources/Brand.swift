import SwiftUI
import AppKit
import CoreText

/// Brand tokens from docs/design/spec.md (dark theme: amber on deep ink).
enum Brand {
    static let ink = Color(hex: 0x0E141B)
    static let surface = Color(hex: 0x16202B)
    static let surface2 = Color(hex: 0x1E2A37)
    static let surface3 = Color(hex: 0x293748)
    static let border = Color(hex: 0x2F3E50)
    static let borderStrong = Color(hex: 0x6F8298)
    static let text = Color(hex: 0xF4EFE6)
    static let text2 = Color(hex: 0xB8C1CC)
    static let text3 = Color(hex: 0x94A0AE)
    static let accent = Color(hex: 0xFFC56B)
    static let accentHover = Color(hex: 0xFFD38F)
    static let accentPress = Color(hex: 0xEFAF4A)
    static let onAccent = Color(hex: 0x1A1206)
    static let accentWash = Color(hex: 0xFFC56B).opacity(0.14)
    static let ok = Color(hex: 0x6FD6A8)
    static let warn = Color(hex: 0xFFB454)
    static let danger = Color(hex: 0xFF8E8E)
    static let focus = Color(hex: 0x8CCBFF)

    static func font(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        fontsRegistered ? Font.custom("Lexend", size: size).weight(weight) : .system(size: size, weight: weight)
    }

    private(set) static var fontsRegistered = false
    static func registerFonts() {
        guard !fontsRegistered else { return }
        let dir = Bundle.main.resourceURL?.appendingPathComponent("fonts")
        let urls = ((try? FileManager.default.contentsOfDirectory(at: dir ?? URL(fileURLWithPath: "/nonexistent"), includingPropertiesForKeys: nil)) ?? [])
            .filter { ["ttf", "otf"].contains($0.pathExtension) }
        for u in urls { CTFontManagerRegisterFontsForURL(u as CFURL, .process, nil) }
        fontsRegistered = NSFont(name: "Lexend", size: 12) != nil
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

// MARK: - The lantern, drawn from extension/ui/logo.svg (64-unit grid, y down)

enum LanternArt {
    enum Style { case tile, markLit, markDim, menuLit, menuDim }

    /// Draws into `rect` of a flipped (y-down) context.
    static func draw(_ style: Style, in ctx: CGContext, rect: CGRect) {
        ctx.saveGState()
        ctx.translateBy(x: rect.minX, y: rect.minY)
        ctx.scaleBy(x: rect.width / 64, y: rect.height / 64)

        let ink = NSColor(hex: 0x0E141B).cgColor
        let metal: CGColor, glass: CGColor, flame: CGColor
        switch style {
        case .tile, .markLit:
            metal = NSColor(hex: 0xFFC56B).cgColor; glass = NSColor(hex: 0xFFE2AE).cgColor; flame = ink
        case .menuLit:
            // Drawn at display time, so it follows a light or dark menu bar.
            let dark = NSAppearance.currentDrawing().bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            metal = NSColor(hex: dark ? 0xF0A93A : 0xC77A0E).cgColor
            glass = NSColor(hex: dark ? 0xFFD68F : 0xF2A93B).cgColor; flame = ink
        case .markDim:
            metal = NSColor(hex: 0x6F8298).cgColor; glass = NSColor(hex: 0x293748).cgColor; flame = NSColor(hex: 0x6F8298).cgColor
        case .menuDim:
            metal = NSColor.black.cgColor; glass = NSColor.clear.cgColor; flame = NSColor.black.cgColor
        }

        if style == .tile {
            // Squircle-ish tile (corner radius 23%) and the soft glow disc.
            ctx.addPath(CGPath(roundedRect: CGRect(x: 0, y: 0, width: 64, height: 64), cornerWidth: 15, cornerHeight: 15, transform: nil))
            ctx.setFillColor(ink); ctx.fillPath()
            let glow = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB),
                                  colors: [NSColor(hex: 0xFFC56B, alpha: 0.30).cgColor, NSColor(hex: 0xFFC56B, alpha: 0.10).cgColor,
                                           NSColor(hex: 0xFFC56B, alpha: 0).cgColor] as CFArray,
                                  locations: [0, 0.75, 1])!
            ctx.drawRadialGradient(glow, startCenter: CGPoint(x: 32, y: 36), startRadius: 0,
                                   endCenter: CGPoint(x: 32, y: 36), endRadius: 24, options: [])
        }

        let menu = style == .menuLit || style == .menuDim
        // Handle (dropped at menu-bar size, per the spec's small-size rule it stays: 18 pt is not 16 px).
        ctx.setStrokeColor(metal); ctx.setLineWidth(menu ? 4.5 : 3.5); ctx.setLineCap(.round)
        ctx.addArc(center: CGPoint(x: 32, y: 15), radius: 9, startAngle: .pi, endAngle: 0, clockwise: false)
        ctx.strokePath()
        // Cap
        fillRound(ctx, CGRect(x: 20, y: 15, width: 24, height: 6), 3, metal)
        // Glass
        let glassRect = CGRect(x: 18, y: 23, width: 28, height: 26)
        if style == .menuDim {
            ctx.addPath(CGPath(roundedRect: glassRect.insetBy(dx: 2.5, dy: 2.5), cornerWidth: 7, cornerHeight: 7, transform: nil))
            ctx.setStrokeColor(metal); ctx.setLineWidth(5); ctx.strokePath()
        } else {
            fillRound(ctx, glassRect, 9, glass)
        }
        // Flame: a rounded Play triangle
        let tri = CGMutablePath()
        tri.move(to: CGPoint(x: 29.6, y: 30.6)); tri.addLine(to: CGPoint(x: 29.6, y: 41.4)); tri.addLine(to: CGPoint(x: 39.4, y: 36)); tri.closeSubpath()
        ctx.addPath(tri); ctx.setFillColor(flame); ctx.fillPath()
        ctx.addPath(tri); ctx.setStrokeColor(flame); ctx.setLineWidth(2.2); ctx.setLineJoin(.round); ctx.strokePath()
        // Base
        fillRound(ctx, CGRect(x: 21, y: 51, width: 22, height: 5), 2.5, metal)
        ctx.restoreGState()
    }

    private static func fillRound(_ ctx: CGContext, _ r: CGRect, _ radius: CGFloat, _ color: CGColor) {
        ctx.addPath(CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil))
        ctx.setFillColor(color); ctx.fillPath()
    }

    static func image(_ style: Style, size: CGFloat) -> NSImage {
        let img = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            guard let ctx = NSGraphicsContext.current?.cgContext else { return false }
            draw(style, in: ctx, rect: rect)
            return true
        }
        img.isTemplate = style == .menuDim
        return img
    }

    /// Exact-pixel PNG (for the .icns and DMG art).
    static func png(_ style: Style, pixels: Int) -> Data? {
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
                                         samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                         bytesPerRow: 0, bitsPerPixel: 0),
              let gc = NSGraphicsContext(bitmapImageRep: rep) else { return nil }
        let ctx = gc.cgContext
        ctx.translateBy(x: 0, y: CGFloat(pixels)); ctx.scaleBy(x: 1, y: -1)
        // macOS icon grid: the artwork sits inside ~80% of the canvas, leaving room for the shadow.
        let inset = style == .tile ? CGFloat(pixels) * 0.1 : 0
        if style == .tile {
            ctx.setShadow(offset: CGSize(width: 0, height: CGFloat(pixels) * 0.012), blur: CGFloat(pixels) * 0.03,
                          color: NSColor(white: 0, alpha: 0.35).cgColor)
        }
        draw(style, in: ctx, rect: CGRect(x: inset, y: inset, width: CGFloat(pixels) - 2 * inset, height: CGFloat(pixels) - 2 * inset))
        return rep.representation(using: .png, properties: [:])
    }
}

/// The lantern as a SwiftUI view, with an optional breathing glow while it works.
struct LanternView: View {
    var lit = true
    var size: CGFloat = 96
    var breathing = false
    @State private var pulse = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Circle()
                .fill(RadialGradient(colors: [Brand.accent.opacity(lit ? 0.34 : 0), Brand.accent.opacity(0)],
                                     center: .center, startRadius: 0, endRadius: size * 0.9))
                .frame(width: size * 1.9, height: size * 1.9)
                .scaleEffect(pulse ? 1.08 : 0.94)
                .opacity(pulse ? 1 : 0.75)
            Image(nsImage: LanternArt.image(lit ? .markLit : .markDim, size: size))
                .resizable().frame(width: size, height: size)
        }
        .frame(width: size * 1.4, height: size * 1.4)
        .animation(.easeInOut(duration: 0.6), value: lit)
        .onAppear {
            guard breathing, !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1.8).repeatForever(autoreverses: true)) { pulse = true }
        }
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
            .shadow(color: Brand.accent.opacity(enabled ? 0.28 : 0), radius: 18, y: 4)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
            .contentShape(Rectangle())
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(Brand.font(17, .medium))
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
            .foregroundStyle(configuration.isPressed ? Brand.accentPress : Brand.accent)
            .underline()
            .contentShape(Rectangle())
    }
}

/// Ink page with one soft amber glow at the top, as on every Lantern page.
struct BrandBackground: View {
    var body: some View {
        ZStack(alignment: .top) {
            Brand.ink
            RadialGradient(colors: [Brand.accent.opacity(0.13), Brand.accent.opacity(0)],
                           center: .top, startRadius: 0, endRadius: 420)
                .frame(height: 420)
        }
        .ignoresSafeArea()
    }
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
