using System.Windows;
using System.Windows.Controls;
using System.Text.Json.Nodes;
using BadCharacters.Studio.Core;

namespace BadCharacters.Studio.Pages;

/// <summary>
/// Clothing: one card per outfit slot, with garment, colours, pattern and torn hems, plus a
/// fold-out "Cut &amp; fit" section: re-cut sleeves / length / looseness (core cut.ts) and move /
/// resize / turn the piece (core fit.ts). Every value is unbounded; the ranges are suggestions.
/// </summary>
public sealed class ClothingPage(StudioContext ctx) : StudioPage(ctx)
{
    public override void Build()
    {
        H1("Clothing");
        Note("Generated clothes fit every body and hide the skin underneath automatically. ✂ Cut & fit re-cuts a piece: sleeves, length, looseness, position. Theme and the 🎲 Outfit reroll are on the Character page.");

        foreach (var slot in Catalog.Slots)
        {
            var p = new StackPanel();
            var head = new DockPanel { Margin = new Thickness(0, 0, 0, 6) };
            head.Children.Add(new TextBlock { Text = Pretty(slot.Id), FontWeight = FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
            p.Children.Add(head);

            var path = $"outfit.{slot.Id}";
            Combo("Garment", slot.Garments, g => g.Id, $"{path}.id", p);
            var colors = new StackPanel { Orientation = Orientation.Horizontal };
            Color("", $"{path}.color", colors).Margin = new Thickness(0, 0, 6, 0);
            Color("", $"{path}.color2", colors).ToolTip = "Trim / accent colour";
            p.Children.Add(Row("Colours", colors, stretch: false));
            Combo("Pattern", Catalog.Patterns, x => x.Id, $"{path}.pattern", p, fallback: "solid");
            Check("Torn hems", $"{path}.torn", to: p);
            if (slot.Id != "prop") CutAndFit(slot.Id, path, p);

            var card = Card(p);
            // dim the card when the slot is empty
            OnSync(() => card.Opacity = Doc.GetString($"{path}.id") is null or "none" ? 0.6 : 1);
        }
    }

    /// <summary>The fold-out adjustments under a slot. The toggle lights up when anything is changed.</summary>
    void CutAndFit(string slot, string path, StackPanel to)
    {
        var cuts = Catalog.CutKeys.Where(k => k.Slots is null || k.Slots.Contains(slot)).ToList();
        var fits = Catalog.FitKeys;
        if (cuts.Count == 0 && fits.Count == 0) return;

        var panel = new StackPanel { Visibility = Visibility.Collapsed, Margin = new Thickness(0, 4, 0, 0) };
        var toggle = new Button { Content = "✂ Cut & fit", Style = Res<Style>("ToolButton"), HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 6, 0, 0), ToolTip = "Re-cut sleeves, length and looseness; move, resize or turn this piece" };
        toggle.Click += (_, _) => panel.Visibility = panel.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
        to.Children.Add(toggle);
        to.Children.Add(panel);

        void Fields(string group, List<AdjustKey> keys)
        {
            if (keys.Count == 0) return;
            H2(group, panel);
            foreach (var k in keys)
            {
                var def = k.Def;
                var f = Number(k.Label, $"{path}.{group.ToLowerInvariant()}.{k.Key}", k.Min, k.Max, k.Step, k.Unit, decimals: k.Step < 1 ? 1 : 0, fallback: def, def: () => def, to: panel);
                if (k.Tip is not null) f.ToolTip = k.Tip;
            }
        }
        Fields("Cut", cuts);
        Fields("Fit", fits);
        Btn("Reset cut & fit", () =>
        {
            Doc.Set($"{path}.cut", null);
            Doc.Set($"{path}.fit", null);
        }, "Back to the garment exactly as generated", panel);

        bool Changed(string group, List<AdjustKey> keys) =>
            Doc.Get($"{path}.{group}") is JsonObject && keys.Any(k => Doc.GetNumber($"{path}.{group}.{k.Key}", k.Def) != k.Def);
        OnSync(() => toggle.Foreground = Changed("cut", cuts) || Changed("fit", fits)
            ? Res<System.Windows.Media.Brush>("AccentHi")
            : Res<System.Windows.Media.Brush>("Text"));
    }
}
