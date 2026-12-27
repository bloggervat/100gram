import UIKit

/// Snapshot once, alongside the renderer chosen by AyuAppearancePlus at launch.
public enum AyuLegacy {
    public enum Part: String, CaseIterable {
        case bars, bubbles, wallpaper, composer, chats, grouped, icons, buttons
        private var key: String { "100gram.legacy." + self.rawValue }
        public var selected: Bool {
            get { UserDefaults.standard.object(forKey: self.key) as? Bool ?? true }
            nonmutating set { UserDefaults.standard.set(newValue, forKey: self.key) }
        }
    }

    private static let parts = Set(Part.allCases.filter { $0.selected })
    public static func active(_ part: Part) -> Bool {
        return AyuAppearancePlus.launchClassicDesign && parts.contains(part)
    }

    private final class Backing: CAGradientLayer { var dark = false }
    public enum Surface: String { case bar, tabs, input, paper, row }

    public static func grouped(_ original: UIColor, dark: Bool) -> UIColor {
        guard active(.grouped) else { return original }
        return UIColor(rgb: dark ? 0x222C38 : 0xCDD5DF)
    }

    /// Reuse a single backing layer across layout passes. No extra hit targets.
    public static func paint(_ surface: Surface, on host: CALayer, size: CGSize, dark: Bool, hidden: Bool = false) {
        let name = "100gram." + surface.rawValue
        let layer: Backing
        if let existing = host.sublayers?.first(where: { $0.name == name }) as? Backing {
            layer = existing
        } else {
            layer = Backing()
            layer.name = name
            if surface == .paper { host.addSublayer(layer) }
            else { host.insertSublayer(layer, at: 0) }
        }
        let palette: [UInt32]
        switch surface {
        case .paper: palette = dark ? [0x182431, 0x243342] : [0xB8C8D9, 0xDEEBF3]
        case .row: palette = dark ? [0x26313D, 0x1A232D] : [0xFFFFFF, 0xF0F4F8]
        case .tabs: palette = dark ? [0x484F59, 0x292F39, 0x161B23, 0x090F16] : [0xEFF5FB, 0xD1DDEB, 0xC2D0DF, 0xA3B5CA]
        case .bar, .input: palette = dark ? [0x52677D, 0x374D65, 0x2B4158, 0x1B2C40] : [0xE3ECF6, 0xBBCDE1, 0xA7BED6, 0x8CA8C6]
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer.isHidden = hidden
        layer.frame = CGRect(origin: .zero, size: size)
        if layer.colors == nil || layer.dark != dark {
            layer.dark = dark
            layer.colors = palette.map { UIColor(rgb: $0).cgColor }
            if palette.count == 4 { layer.locations = [0, 0.49, 0.5, 1] }
            if surface != .paper {
                layer.borderColor = UIColor(white: 0, alpha: surface == .row ? 0.10 : 0.28).cgColor
                layer.borderWidth = UIScreenPixel
            }
        }
        layer.cornerRadius = host.cornerRadius
        CATransaction.commit()
    }

    public static func emboss(_ context: CGContext, rect: CGRect) {
        let colors = [UIColor(white: 1, alpha: 0.42).cgColor, UIColor(white: 0, alpha: 0.18).cgColor]
        if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: nil) {
            context.drawLinearGradient(gradient, start: rect.origin, end: CGPoint(x: rect.minX, y: rect.maxY), options: [])
        }
    }

    public static func shade(_ context: CGContext, size: CGSize, incoming: Bool, fill: UIColor) {
        var brightness: CGFloat = 1
        fill.getHue(nil, saturation: nil, brightness: &brightness, alpha: nil)
        let colors: [UInt32] = brightness < 0.55
            ? (incoming ? [0x425260, 0x253340] : [0x336D9C, 0x18466C])
            : (incoming ? [0xFFFFFF, 0xE2E7EC] : [0xD6F2FF, 0x86C9F6])
        guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: colors.map { UIColor(rgb: $0).cgColor } as CFArray, locations: nil) else { return }
        context.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
    }
}
