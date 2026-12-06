using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace BadCharacters.Studio.Pages;

/// <summary>
/// Animations: browse all clips by category, click one to play it. The tick on each clip decides
/// whether it goes into the exported GLB (recipe <c>mesh.clips</c>; unset = all of them).
/// </summary>
public sealed class AnimationsPage(StudioContext ctx) : StudioPage(ctx)
{
    private readonly ListBox _list = new() { Margin = new Thickness(0, 6, 0, 0) };
    private readonly TextBox _search = new();
    private readonly TextBlock _count = new() { Style = (Style)Application.Current.Resources["Blurb"] };
    private string _category = "all";
    private WrapPanel? _cats;

    public override void Build()
    {
        H1("Animations");
        _search.TextChanged += (_, _) => Refill();
        Add(Row("Search", _search));

        _cats = Add(new WrapPanel { Margin = new Thickness(0, 6, 0, 0) });
        var tools = new WrapPanel();
        Btn("Export all", () => Doc.Set("mesh.clips", null), "Every clip goes into the GLB", tools);
        Btn("Export none", () => Doc.Set("mesh.clips", new JsonArray()), "Then tick the ones you want", tools);
        Add(tools);
        Add(_count);

        // the list scrolls on its own; the page around it doesn't need to
        VerticalScrollBarVisibility = ScrollBarVisibility.Disabled;
        var dock = new DockPanel();
        Body.Children.Remove(_count);
        foreach (UIElement child in Body.Children.Cast<UIElement>().ToList())
        {
            Body.Children.Remove(child);
            DockPanel.SetDock(child, Dock.Top);
            dock.Children.Add(child);
        }
        DockPanel.SetDock(_count, Dock.Top);
        dock.Children.Add(_count);
        dock.Children.Add(_list);
        dock.Margin = Body.Margin;
        Content = dock;

        _list.SelectionChanged += (_, _) =>
        {
            if (_list.SelectedItem is ListBoxItem { Tag: string name } && name != Ctx.CurrentClip) Ctx.PlayClip(name);
        };
        OnSync(Refill);
    }

    /// <summary>The viewport built a character: its clip list may have changed.</summary>
    public void ClipsChanged()
    {
        BuildCategories();
        Refill();
    }

    private string CategoryOf(string clip) =>
        Catalog.ClipCategories.FirstOrDefault(c => c.Match?.IsMatch(clip) == true)?.Id ?? "other";

    private void BuildCategories()
    {
        if (_cats is null) return;
        _cats.Children.Clear();
        var counts = Ctx.Clips.GroupBy(CategoryOf).ToDictionary(g => g.Key, g => g.Count());
        void Chip(string id, string label)
        {
            var b = new System.Windows.Controls.Primitives.ToggleButton { Content = label, Style = Res<Style>("Chip"), IsChecked = id == _category };
            b.Click += (_, _) => { _category = id; BuildCategories(); Refill(); };
            _cats.Children.Add(b);
        }
        Chip("all", $"All {Ctx.Clips.Length}");
        foreach (var c in Catalog.ClipCategories.Where(c => counts.ContainsKey(c.Id)))
            Chip(c.Id, $"{c.Icon} {c.Label} {counts[c.Id]}");
    }

    private void Refill()
    {
        var q = _search.Text.Trim();
        var exported = Doc.Get("mesh.clips") is JsonArray arr ? arr.Select(n => n?.GetValue<string>()).ToHashSet() : null;
        var shown = Ctx.Clips
            .Where(c => _category == "all" || CategoryOf(c) == _category)
            .Where(c => q.Length == 0 || c.Contains(q, StringComparison.OrdinalIgnoreCase))
            .ToList();
        _list.Items.Clear();
        foreach (var clip in shown)
        {
            var row = new DockPanel();
            var tick = new CheckBox { IsChecked = exported?.Contains(clip) ?? true, ToolTip = "Include in the exported GLB", Margin = new Thickness(0, 0, 6, 0) };
            tick.Click += (_, _) => SetExported(clip, tick.IsChecked == true);
            row.Children.Add(tick);
            row.Children.Add(new TextBlock { Text = Label(clip), VerticalAlignment = VerticalAlignment.Center });
            var item = new ListBoxItem { Content = row, Tag = clip };
            _list.Items.Add(item);
            if (clip == Ctx.CurrentClip) _list.SelectedItem = item;
        }
        int total = exported?.Count ?? Ctx.Clips.Length;
        _count.Text = $"{shown.Count} shown · {total} of {Ctx.Clips.Length} go into the export";
        _count.Foreground = Res<Brush>("Dim");
    }

    private void SetExported(string clip, bool on)
    {
        var set = Doc.Get("mesh.clips") is JsonArray arr
            ? arr.Select(n => n!.GetValue<string>()).ToList()
            : Ctx.Clips.ToList();
        set.Remove(clip);
        if (on) set.Add(clip);
        Doc.Set("mesh.clips", set.Count == Ctx.Clips.Length ? null : new JsonArray(set.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()));
    }

    private static string Label(string clip) =>
        clip == "RestPose" ? "Rest pose" : System.Text.RegularExpressions.Regex.Replace(clip.Replace("Upper_", "⬆ "), "([a-z])([A-Z])", "$1 $2");
}
