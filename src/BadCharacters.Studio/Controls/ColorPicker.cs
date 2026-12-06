using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;

namespace BadCharacters.Studio.Controls;

/// <summary>
/// A colour swatch button. Click it for a small popup: a grid of swatches plus a hex box.
/// Colours are "#rrggbb" strings, as in the recipe.
/// </summary>
public sealed class ColorPicker : Button
{
    private readonly Border _swatch = new() { Width = 30, Height = 18, CornerRadius = new CornerRadius(3) };
    private readonly Popup _popup = new() { StaysOpen = false, Placement = PlacementMode.Bottom, AllowsTransparency = true };
    private readonly TextBox _hex = new() { Width = 90, Margin = new Thickness(0, 8, 0, 0) };
    private string _color = "#808080";

    public event Action<string>? ColorChanged;

    /// <summary>Swatches shown in the popup (the catalog's skin tones and hair colours plus a basic palette).</summary>
    public static List<string> Palette { get; } =
    [
        "#f2f2f2", "#bdbdbd", "#7a7a7a", "#3a3a3a", "#141414", "#5a3a22", "#8a5a2b", "#c9a66b",
        "#8b1e1e", "#c0392b", "#e67e22", "#f1c40f", "#556b2f", "#2e7d32", "#1abc9c", "#2c6e8f",
        "#1f3a93", "#5b2c83", "#8e44ad", "#d16ba5", "#4b5320", "#c2b280", "#36454f", "#7c4dff",
    ];

    public ColorPicker()
    {
        Padding = new Thickness(3);
        Content = _swatch;
        Click += (_, _) => Open();
        _popup.PlacementTarget = this;
        _hex.KeyDown += (_, e) =>
        {
            if (e.Key == System.Windows.Input.Key.Enter) { Pick(_hex.Text); _popup.IsOpen = false; }
        };
    }

    public string Color
    {
        get => _color;
        set
        {
            _color = value;
            _swatch.Background = ToBrush(value);
        }
    }

    private void Open()
    {
        var grid = new WrapPanel { Width = 8 * 26 };
        foreach (var c in Palette.Distinct())
        {
            var b = new Button { Width = 22, Height = 22, Margin = new Thickness(2), Padding = new Thickness(0), Background = ToBrush(c), ToolTip = c };
            b.Click += (_, _) => { Pick(c); _popup.IsOpen = false; };
            grid.Children.Add(b);
        }
        _hex.Text = _color;
        var panel = new StackPanel();
        panel.Children.Add(grid);
        var row = new StackPanel { Orientation = Orientation.Horizontal };
        row.Children.Add(new TextBlock { Text = "Hex ", VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(2, 8, 6, 0), Foreground = (Brush)Application.Current.Resources["Dim"] });
        row.Children.Add(_hex);
        panel.Children.Add(row);
        _popup.Child = new Border
        {
            Background = (Brush)Application.Current.Resources["Panel2"],
            BorderBrush = (Brush)Application.Current.Resources["Line"],
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(6),
            Padding = new Thickness(8),
            Child = panel,
        };
        _popup.IsOpen = true;
        _hex.Focus();
    }

    private void Pick(string text)
    {
        var c = Normalize(text);
        if (c is null) return;
        Color = c;
        ColorChanged?.Invoke(c);
    }

    /// <summary>"abc", "#aabbcc", "AABBCC" → "#aabbcc"; anything else → null.</summary>
    public static string? Normalize(string text)
    {
        var s = text.Trim().TrimStart('#');
        if (s.Length == 3) s = string.Concat(s.Select(ch => $"{ch}{ch}"));
        return s.Length == 6 && int.TryParse(s, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out _) ? "#" + s.ToLowerInvariant() : null;
    }

    public static Brush ToBrush(string hex)
    {
        try { return new SolidColorBrush((System.Windows.Media.Color)ColorConverter.ConvertFromString(hex)); }
        catch { return Brushes.Magenta; }
    }
}
