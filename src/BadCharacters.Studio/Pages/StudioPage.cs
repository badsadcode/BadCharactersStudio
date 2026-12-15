using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using BadCharacters.Studio.Controls;
using BadCharacters.Studio.Core;

namespace BadCharacters.Studio.Pages;

/// <summary>What every page gets: the recipe, the core's catalog, and the bridge.</summary>
public sealed class StudioContext
{
    public required RecipeDocument Doc { get; init; }
    public required CoreBridge Bridge { get; init; }
    /// <summary>Your own model, if one is being rigged.</summary>
    public required RigSession Rig { get; init; }
    /// <summary>The viewport shows your own model: Animations and Export are about it, not the recipe.</summary>
    public bool ModelActive { get; set; }
    public Catalog Catalog { get; set; } = new();
    /// <summary>The recipe as last rolled / loaded: "reset" goes back to these values.</summary>
    public JsonObject Baseline { get; set; } = new();
    /// <summary>Clip names of the character in the viewport.</summary>
    public string[] Clips { get; set; } = [];
    public string CurrentClip { get; set; } = "Idle";
    public required Action<string> Toast { get; init; }
    public required Action<string> PlayClip { get; init; }

    /// <summary>Clips that go into the export of what's in the viewport; null = all of them.</summary>
    public List<string>? ExportClips
    {
        get => ModelActive ? Rig.Clips : Doc.Get("mesh.clips") is JsonArray a ? a.Select(n => n!.GetValue<string>()).ToList() : null;
        set
        {
            if (ModelActive) Rig.SetClips(value);
            else Doc.Set("mesh.clips", value is null ? null : new JsonArray(value.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()));
        }
    }

    /// <summary>Ask the core to transform the recipe (style change, reroll…) and adopt the result.</summary>
    public async Task<JsonObject?> ApplyOp(object op, bool frame = false)
    {
        var reply = await Bridge.Op(op);
        if (reply["recipe"] is not JsonObject rc) return reply;
        var recipe = JsonNode.Parse(rc.ToJsonString())!.AsObject();
        Baseline = JsonNode.Parse(rc.ToJsonString())!.AsObject();
        Doc.Replace(recipe, frame);
        return reply;
    }

    public double BaselineNumber(string path, double fallback = 0)
    {
        JsonNode? node = Baseline;
        foreach (var key in path.Split('.'))
            if (node is not JsonObject o || !o.TryGetPropertyValue(key, out node)) return fallback;
        return node is JsonValue v && v.TryGetValue(out double d) ? d : fallback;
    }
}

/// <summary>
/// A page in the left panel. Pages are built in code from the catalog, with small helpers
/// that bind a control to a recipe path. <see cref="Sync"/> pulls the recipe's values back into
/// the controls after a change (skipping the control that made it).
/// </summary>
public abstract class StudioPage : ScrollViewer
{
    protected readonly StudioContext Ctx;
    protected readonly StackPanel Body = new() { Margin = new Thickness(14, 12, 14, 24) };
    private readonly List<Action<object?>> _sync = [];

    protected RecipeDocument Doc => Ctx.Doc;
    protected Catalog Catalog => Ctx.Catalog;

    protected StudioPage(StudioContext ctx)
    {
        Ctx = ctx;
        VerticalScrollBarVisibility = ScrollBarVisibility.Auto;
        HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled;
        Content = Body;
    }

    /// <summary>Build the controls. Called once the catalog has arrived.</summary>
    public abstract void Build();

    public void Sync(object? source = null)
    {
        foreach (var s in _sync) s(source);
    }

    protected void OnSync(Action sync) => _sync.Add(_ => sync());

    // ────────────────────────────────────────────────────────────── text ──
    protected TextBlock H1(string text) => Add(new TextBlock { Text = text, Style = Res<Style>("H1") });
    protected TextBlock H2(string text, Panel? to = null) => Add(new TextBlock { Text = text.ToUpperInvariant(), Style = Res<Style>("H2") }, to);
    protected TextBlock Blurb(Func<string> text, Panel? to = null)
    {
        var tb = Add(new TextBlock { Style = Res<Style>("Blurb") }, to);
        OnSync(() => tb.Text = text());
        return tb;
    }
    protected TextBlock Note(string text, Panel? to = null) => Add(new TextBlock { Text = text, Style = Res<Style>("Blurb") }, to);

    // ─────────────────────────────────────────────────────────── controls ──
    protected ValueField Number(string label, string path, double min, double max, double step = 0.01,
        string unit = "", int decimals = 2, bool sign = false, double fallback = 0, Func<double>? def = null, Panel? to = null)
    {
        var f = new ValueField(label) { Min = min, Max = max, Step = step, Unit = unit, Decimals = decimals, ShowSign = sign, Default = def ?? (() => Ctx.BaselineNumber(path, fallback)) };
        f.ValueChanged += v => Doc.SetNumber(path, v, f);
        _sync.Add(src => { if (!ReferenceEquals(src, f)) f.Value = Doc.GetNumber(path, fallback); });
        return Add(f, to);
    }

    protected ComboBox Combo<T>(string label, IEnumerable<T> items, Func<T, string> idOf, string path, Panel? to = null, Action<string>? onPick = null, string? fallback = null)
    {
        var list = items.ToList();
        var cb = new ComboBox { ItemsSource = list };
        bool syncing = false;
        cb.SelectionChanged += (_, _) =>
        {
            if (syncing || cb.SelectedItem is not T item) return;
            if (onPick is not null) onPick(idOf(item));
            else Doc.Set(path, JsonValue.Create(idOf(item)), cb);
        };
        _sync.Add(src =>
        {
            if (ReferenceEquals(src, cb)) return;
            syncing = true;
            var id = Doc.GetString(path) ?? fallback;
            cb.SelectedItem = list.FirstOrDefault(x => idOf(x) == id);
            syncing = false;
        });
        Add(Row(label, cb), to);
        return cb;
    }

    protected CheckBox Check(string label, string path, bool fallback = false, Panel? to = null)
    {
        var c = new CheckBox { Content = label };
        bool syncing = false;
        c.Click += (_, _) => { if (!syncing) Doc.Set(path, JsonValue.Create(c.IsChecked == true), c); };
        _sync.Add(src =>
        {
            if (ReferenceEquals(src, c)) return;
            syncing = true;
            c.IsChecked = Doc.GetBool(path, fallback);
            syncing = false;
        });
        return Add(c, to);
    }

    protected ColorPicker Color(string label, string path, Panel? to = null)
    {
        var p = new ColorPicker();
        p.ColorChanged += c => Doc.Set(path, JsonValue.Create(c), p);
        _sync.Add(src => { if (!ReferenceEquals(src, p)) p.Color = Doc.GetString(path) ?? "#808080"; });
        // no label: the caller places it (a row of swatches, a colour pair)
        if (label.Length == 0) { if (to is not null) Add(p, to); }
        else Add(Row(label, p, stretch: false), to);
        return p;
    }

    /// <summary>A wrap of toggle chips; the one whose id is <paramref name="current"/>() lights up.</summary>
    protected WrapPanel Chips(IEnumerable<(string Id, string Label, string? Tip)> items, Func<string?> current, Action<string> click, Panel? to = null)
    {
        var wrap = new WrapPanel();
        var chips = new List<(string Id, ToggleButton Button)>();
        foreach (var (id, label, tip) in items)
        {
            var b = new ToggleButton { Content = label, Style = Res<Style>("Chip"), ToolTip = tip };
            b.Click += (_, _) => { b.IsChecked = id == current(); click(id); };
            chips.Add((id, b));
            wrap.Children.Add(b);
        }
        OnSync(() =>
        {
            var cur = current();
            foreach (var (id, b) in chips) b.IsChecked = id == cur;
        });
        return Add(wrap, to);
    }

    protected Button Btn(string text, Action click, string? tip = null, Panel? to = null, bool primary = false)
    {
        var b = new Button { Content = text, ToolTip = tip, Margin = new Thickness(0, 0, 6, 6) };
        if (primary) b.Style = Res<Style>("Primary");
        b.Click += (_, _) => click();
        return Add(b, to);
    }

    protected static Grid Row(string label, FrameworkElement control, bool stretch = true)
    {
        var g = new Grid { Margin = new Thickness(0, 0, 0, 5) };
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(118) });
        g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        g.Children.Add(new TextBlock { Text = label, VerticalAlignment = VerticalAlignment.Center, Foreground = Res<Brush>("Dim") });
        if (!stretch) control.HorizontalAlignment = HorizontalAlignment.Left;
        Grid.SetColumn(control, 1);
        g.Children.Add(control);
        return g;
    }

    protected Border Card(Panel content, Panel? to = null) =>
        Add(new Border { Style = Res<Style>("Card"), Child = content, Margin = new Thickness(0, 0, 0, 10), Padding = new Thickness(10) }, to);

    protected T Add<T>(T element, Panel? to = null) where T : UIElement
    {
        (to ?? Body).Children.Add(element);
        return element;
    }

    protected static T Res<T>(string key) => (T)Application.Current.Resources[key];

    /// <summary>"waistcoat" → "Waistcoat", "upperArms" → "Upper arms".</summary>
    protected static string Pretty(string id)
    {
        if (id.Length == 0) return id;
        var s = System.Text.RegularExpressions.Regex.Replace(id, "([a-z])([A-Z])", "$1 $2").ToLowerInvariant();
        return char.ToUpperInvariant(s[0]) + s[1..];
    }
}
