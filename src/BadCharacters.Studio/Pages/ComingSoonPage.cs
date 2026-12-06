using System.Windows;
using System.Windows.Controls;

namespace BadCharacters.Studio.Pages;

/// <summary>A page from Noor's layout that isn't ported yet: says what it will be and when.</summary>
public sealed class ComingSoonPage(StudioContext ctx, string title, string what, string when) : StudioPage(ctx)
{
    public override void Build()
    {
        H1(title);
        var p = new StackPanel();
        p.Children.Add(new TextBlock { Text = what, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 8) });
        p.Children.Add(new TextBlock { Text = when, Style = Res<Style>("Blurb") });
        Card(p);
    }
}
