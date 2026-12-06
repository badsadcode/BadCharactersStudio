using System.Windows;
using System.Windows.Controls;

namespace BadCharacters.Studio.Pages;

/// <summary>Clothing: one card per outfit slot, with garment, colours, pattern and torn hems.</summary>
public sealed class ClothingPage(StudioContext ctx) : StudioPage(ctx)
{
    public override void Build()
    {
        H1("Clothing");
        Note("Generated clothes fit every body and hide the skin underneath automatically. Theme and the 🎲 Outfit reroll are on the Character page.");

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

            var card = Card(p);
            // dim the card when the slot is empty
            OnSync(() => card.Opacity = Doc.GetString($"{path}.id") is null or "none" ? 0.6 : 1);
        }
    }
}
