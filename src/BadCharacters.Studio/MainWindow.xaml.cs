using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using BadCharacters.Studio.Core;
using BadCharacters.Studio.Pages;
using Microsoft.Win32;

namespace BadCharacters.Studio;

/// <summary>
/// The Studio window: wires the recipe, the bridge to the core, and the pages together.
/// Layout follows Noor's mockup: nav | page | viewport | info, outfit layers and export.
/// </summary>
public partial class MainWindow : Window
{
    private readonly RecipeDocument _doc = new();
    private readonly CoreBridge _bridge;
    private readonly StudioContext _ctx;
    private readonly List<(RadioButton Button, StudioPage Page)> _pages = [];
    private StudioPage? _current;
    private AnimationsPage? _animations;
    private bool _playing = true;
    private bool _scrubbing;
    private bool _settingTimeline;
    private double _duration;
    /// <summary>Garments taken off with the eye button, so the eye can put them back.</summary>
    private readonly Dictionary<string, JsonNode> _hidden = [];
    private readonly DispatcherTimer _toastTimer = new() { Interval = TimeSpan.FromSeconds(4) };

    private static readonly string AppData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BadCharactersStudio");
    private static readonly string AutosavePath = Path.Combine(AppData, "last.badchar.json");

    public MainWindow()
    {
        InitializeComponent();
        _bridge = new CoreBridge(Viewport);
        _ctx = new StudioContext
        {
            Doc = _doc,
            Bridge = _bridge,
            Toast = Toast,
            PlayClip = PlayClip,
        };

        foreach (var s in new[] { 0.1, 0.25, 0.5, 1.0, 1.5, 2.0 }) SpeedBox.Items.Add(new ComboBoxItem { Content = $"{s:0.##}×", Tag = s });
        SpeedBox.SelectedIndex = 3;

        _doc.Changed += OnRecipeChanged;
        _bridge.Ready += OnCoreReady;
        _bridge.Building += () => SetStatus("Building…", busy: true);
        _bridge.Built += OnBuilt;
        _bridge.Time += OnTime;
        _bridge.Error += msg => SetStatus("The core hit a problem: " + msg.Split('\n')[0], error: true);
        _toastTimer.Tick += (_, _) => { _toastTimer.Stop(); StatusDot.Fill = (Brush)FindResource("Ok"); };

        SourceInitialized += (_, _) => UseDarkTitleBar();
        Loaded += async (_, _) =>
        {
            try
            {
                await _bridge.StartAsync();
            }
            catch (Exception ex)
            {
                ViewportMessage.Text = "Couldn't start the 3D viewport.\n\n" + ex.Message +
                    "\n\nBadCharacters Studio needs the Microsoft Edge WebView2 Runtime (part of Windows 11, free download for Windows 10).";
                SetStatus("Viewport failed to start", error: true);
            }
        };
        Closing += (_, _) => Autosave();
        PreviewKeyDown += OnKey;
    }

    // ═══════════════════════════════════════════════════════ start-up ══
    private async void OnCoreReady(Catalog catalog)
    {
        _ctx.Catalog = catalog;
        foreach (var c in catalog.HairColors.Concat(catalog.SkinTones)) if (!Controls.ColorPicker.Palette.Contains(c)) Controls.ColorPicker.Palette.Add(c);
        BuildNav();

        // pick up where you left off; otherwise the first preset
        if (File.Exists(AutosavePath))
        {
            try
            {
                _doc.Load(File.ReadAllText(AutosavePath), null);
                _ctx.Baseline = _doc.Clone();
                SetStatus("Restored your last character");
                return;
            }
            catch { /* a broken autosave just means a fresh start */ }
        }
        await _ctx.ApplyOp(new { kind = "preset", preset = catalog.Presets.FirstOrDefault()?.Id ?? "" }, frame: true);
    }

    private void BuildNav()
    {
        _animations = new AnimationsPage(_ctx);
        var pages = new (string Icon, string Label, StudioPage Page)[]
        {
            ("", "Character", new CharacterPage(_ctx)),
            ("", "Body & Shape", new BodyPage(_ctx)),
            ("", "Clothing", new ClothingPage(_ctx)),
            ("", "Animations", _animations),
            ("", "Export", new ExportPage(_ctx, ExportGlb, () => SaveRecipe(saveAs: true))),
            ("", "Rigging", new ComingSoonPage(_ctx, "Rigging",
                "Rig your own Blender characters: joint markers (with left/right hips, spine and chest, heels and toes), front and side views, bones you can move after rigging, rig presets and a weight-paint view.",
                "The web app's Rig mode works today; it moves here in step 4 of the plan, with those upgrades.")),
            ("", "Attachments", new ComingSoonPage(_ctx, "Attachments",
                "Your own models on the character: hats, beards, sleeves, armour. Follow a bone or wear it, offsets, mirroring, and a body mask per item (tick the body regions it hides).",
                "Step 3 of the plan, together with the Artist Handbook. Until then: the web app's \"My models\".")),
            ("", "Materials", new ComingSoonPage(_ctx, "Materials",
                "Colours, camo patterns and textures across the whole character, plus material overrides per attachment.",
                "Colours and patterns per garment are on the Clothing page for now.")),
            ("", "Outfits", new ComingSoonPage(_ctx, "Outfits",
                "Save a combination of clothes as a reusable outfit and put it on any character.",
                "After the generated-clothes expansion (step 2).")),
            ("", "Library", new ComingSoonPage(_ctx, "Library",
                "A permanent local library: characters, imported base models, clothes and accessories, with thumbnails, categories and tags.",
                "Arrives with Attachments (step 3).")),
            ("", "Batch Export", new ComingSoonPage(_ctx, "Batch Export",
                "Generate whole populations of game-ready NPCs: factions, squads, seed ranges.",
                "Factions and squads live in the web app for now.")),
        };
        Nav.Children.Clear();
        foreach (var (icon, label, page) in pages)
        {
            page.Build();
            var content = new StackPanel { Orientation = Orientation.Horizontal };
            content.Children.Add(new TextBlock { Text = icon, Style = (Style)FindResource("NavIcon") });
            content.Children.Add(new TextBlock { Text = label, VerticalAlignment = VerticalAlignment.Center });
            var rb = new RadioButton { Content = content, Style = (Style)FindResource("NavButton"), GroupName = "nav" };
            if (page is ComingSoonPage) content.Opacity = 0.55;
            rb.Checked += (_, _) => Show(page);
            _pages.Add((rb, page));
            Nav.Children.Add(rb);
        }
        _pages[0].Button.IsChecked = true;
    }

    private void Show(StudioPage page)
    {
        _current = page;
        PageHost.Content = page;
        page.Sync();
    }

    private void ShowPage<T>() where T : StudioPage => _pages.FirstOrDefault(p => p.Page is T).Button?.SetCurrentValue(System.Windows.Controls.Primitives.ToggleButton.IsCheckedProperty, true);

    // ═══════════════════════════════════════════ recipe → everything ══
    private void OnRecipeChanged(RecipeChange change)
    {
        if (change.Path is null) _hidden.Clear();
        _bridge.ShowRecipe(_doc.Root, change.Frame);
        _current?.Sync(change.Source);
        UndoButton.IsEnabled = _doc.CanUndo;
        RedoButton.IsEnabled = _doc.CanRedo;
        Title = $"BadCharacters Studio · {_doc.Name}{(_doc.IsDirty ? " •" : "")}{(_doc.FilePath is null ? "" : " · " + Path.GetFileName(_doc.FilePath))}";
        RefreshLayers();
        RefreshExportSummary();
    }

    private void OnBuilt(BuildStats s, string[] clips, string clip)
    {
        bool clipsChanged = !clips.SequenceEqual(_ctx.Clips);
        _ctx.Clips = clips;
        _ctx.CurrentClip = clip;
        ClipName.Text = clip;
        InfoName.Text = s.Name;
        int hidden = s.Unoptimized > 0 ? (int)Math.Round((1 - (double)s.Triangles / s.Unoptimized) * 100) : 0;
        InfoTris.Text = $"Triangles: {s.Triangles:N0}  ({hidden}% hidden/redundant removed)";
        InfoBones.Text = $"Bones: {s.Bones}   Morphs: {s.Morphs}";
        InfoClips.Text = $"Clips: {s.Clips}";
        InfoHeight.Text = $"Height: {s.Height:0.00} m";
        InfoBuild.Text = $"Generated in {s.GenMs:0} ms";
        StatusRight.Text = $"{s.Name}   ·   {s.Triangles:N0} tris   ·   {s.Bones} bones   ·   {s.Clips} clips";
        if (!_toastTimer.IsEnabled) SetStatus("Ready");
        if (clipsChanged) _animations?.ClipsChanged();
        RefreshExportSummary();
    }

    // ═══════════════════════════════════════════════════ outfit layers ══
    private void RefreshLayers()
    {
        Layers.Children.Clear();
        foreach (var slot in _ctx.Catalog.Slots)
        {
            var id = _doc.GetString($"outfit.{slot.Id}.id");
            bool hidden = _hidden.ContainsKey(slot.Id);
            if (!hidden && id is null or "none") continue;
            var shownId = hidden ? _hidden[slot.Id]["id"]?.GetValue<string>() : id;
            var garment = slot.Garments.FirstOrDefault(g => g.Id == shownId)?.Label ?? shownId;

            var row = new DockPanel { Margin = new Thickness(0, 0, 0, 3) };
            var eye = new Button
            {
                Content = new TextBlock { Text = hidden ? "" : "", FontFamily = new FontFamily("Segoe MDL2 Assets") },
                Padding = new Thickness(6, 3, 6, 3),
                Margin = new Thickness(0, 0, 8, 0),
                ToolTip = hidden ? "Put it back on" : "Take it off",
            };
            var slotId = slot.Id;
            eye.Click += (_, _) => ToggleLayer(slotId);
            row.Children.Add(eye);
            var swatch = new Border { Width = 12, Height = 12, CornerRadius = new CornerRadius(3), Margin = new Thickness(0, 0, 8, 0), Background = Controls.ColorPicker.ToBrush((hidden ? _hidden[slot.Id]["color"]?.GetValue<string>() : _doc.GetString($"outfit.{slot.Id}.color")) ?? "#808080") };
            row.Children.Add(swatch);
            var name = new TextBlock { VerticalAlignment = VerticalAlignment.Center, TextTrimming = TextTrimming.CharacterEllipsis, Cursor = Cursors.Hand, Opacity = hidden ? 0.45 : 1 };
            name.Inlines.Add(new System.Windows.Documents.Run(garment));
            name.Inlines.Add(new System.Windows.Documents.Run($"  {slot.Id}") { Foreground = (Brush)FindResource("Dim"), FontSize = 11 });
            name.MouseLeftButtonUp += (_, _) => ShowPage<ClothingPage>();
            row.Children.Add(name);
            Layers.Children.Add(row);
        }
        if (Layers.Children.Count == 0)
            Layers.Children.Add(new TextBlock { Text = "Nothing on. Brave.", Foreground = (Brush)FindResource("Dim") });
    }

    private void ToggleLayer(string slot)
    {
        if (_hidden.Remove(slot, out var garment))
        {
            _doc.Set($"outfit.{slot}", garment);
            return;
        }
        if (_doc.Get($"outfit.{slot}") is not JsonObject g) return;
        var copy = JsonNode.Parse(g.ToJsonString())!;
        var bare = JsonNode.Parse(g.ToJsonString())!.AsObject();
        bare["id"] = "none";
        _hidden[slot] = copy; // before Set, so the layer list redraws with the eye closed
        _doc.Set($"outfit.{slot}", bare);
    }

    private void RefreshExportSummary()
    {
        int clips = _doc.Get("mesh.clips") is JsonArray a ? a.Count : _ctx.Clips.Length;
        ExportSummary.Text = $"GLB (glTF 2.0) · {clips} clips · {_doc.GetString("mesh.detail") ?? "medium"} detail · {(_doc.GetBool("mesh.morphs") ? "with" : "no")} blend shapes";
    }

    // ═══════════════════════════════════════════════════════ files ══
    private async Task ExportGlb()
    {
        var dlg = new SaveFileDialog
        {
            Title = "Export character",
            Filter = "glTF binary (*.glb)|*.glb",
            FileName = Slug(_doc.Name) + ".glb",
            InitialDirectory = LastFolder(),
        };
        if (dlg.ShowDialog(this) != true) return;
        SetStatus("Exporting… (all the clips: give it a few seconds)", busy: true);
        try
        {
            var bytes = await _bridge.ExportGlb(_doc.Clone());
            await File.WriteAllBytesAsync(dlg.FileName, bytes);
            RememberFolder(dlg.FileName);
            Toast($"Exported {Path.GetFileName(dlg.FileName)} ({bytes.Length / 1024:N0} KB)");
        }
        catch (Exception ex)
        {
            SetStatus("Export failed: " + ex.Message.Split('\n')[0], error: true);
        }
    }

    private Task SaveRecipe(bool saveAs)
    {
        var path = _doc.FilePath;
        if (saveAs || path is null)
        {
            var dlg = new SaveFileDialog
            {
                Title = "Save recipe",
                Filter = "BadCharacters recipe (*.badchar.json)|*.badchar.json|JSON (*.json)|*.json",
                FileName = Slug(_doc.Name) + ".badchar.json",
                InitialDirectory = LastFolder(),
            };
            if (dlg.ShowDialog(this) != true) return Task.CompletedTask;
            path = dlg.FileName;
        }
        File.WriteAllText(path, _doc.ToJson());
        _doc.MarkSaved(path);
        RememberFolder(path);
        Title = $"BadCharacters Studio · {_doc.Name} · {Path.GetFileName(path)}";
        Toast($"Saved {Path.GetFileName(path)}");
        return Task.CompletedTask;
    }

    private void OpenRecipe()
    {
        var dlg = new OpenFileDialog
        {
            Title = "Open recipe",
            Filter = "BadCharacters recipe (*.badchar.json;*.json)|*.badchar.json;*.json",
            InitialDirectory = LastFolder(),
        };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            _doc.Load(File.ReadAllText(dlg.FileName), dlg.FileName);
            _ctx.Baseline = _doc.Clone();
            RememberFolder(dlg.FileName);
            Toast($"Opened {Path.GetFileName(dlg.FileName)}");
        }
        catch (Exception ex)
        {
            MessageBox.Show(this, ex.Message, "That didn't open", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private void Autosave()
    {
        try
        {
            if (_doc.Root.Count == 0) return;
            Directory.CreateDirectory(AppData);
            File.WriteAllText(AutosavePath, _doc.ToJson());
        }
        catch { /* never block closing */ }
    }

    private static readonly string FolderFile = Path.Combine(AppData, "last-folder.txt");
    private static string LastFolder()
    {
        try { if (File.Exists(FolderFile)) return File.ReadAllText(FolderFile).Trim(); } catch { }
        return Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
    }
    private static void RememberFolder(string file)
    {
        try { Directory.CreateDirectory(AppData); File.WriteAllText(FolderFile, Path.GetDirectoryName(file)); } catch { }
    }

    private static string Slug(string s) => System.Text.RegularExpressions.Regex.Replace(s.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-') is { Length: > 0 } x ? x : "character";

    // ═══════════════════════════════════════════════════ toolbar ══
    private void OnSurprise(object sender, RoutedEventArgs e) => _ = _ctx.ApplyOp(new { kind = "surprise", seed = Random.Shared.Next(1, 1_000_000) }, frame: true);
    private void OnOpen(object sender, RoutedEventArgs e) => OpenRecipe();
    private void OnSave(object sender, RoutedEventArgs e) => _ = SaveRecipe(saveAs: Keyboard.Modifiers.HasFlag(ModifierKeys.Shift));
    private void OnExport(object sender, RoutedEventArgs e) => _ = ExportGlb();
    private void OnUndo(object sender, RoutedEventArgs e) => _doc.Undo();
    private void OnRedo(object sender, RoutedEventArgs e) => _doc.Redo();
    private void OnFrame(object sender, RoutedEventArgs e) => _bridge.Frame();

    private void OnKey(object sender, KeyEventArgs e)
    {
        bool ctrl = Keyboard.Modifiers.HasFlag(ModifierKeys.Control);
        bool shift = Keyboard.Modifiers.HasFlag(ModifierKeys.Shift);
        bool typing = Keyboard.FocusedElement is TextBox;
        if (ctrl && e.Key == Key.Z && !typing) { if (shift) _doc.Redo(); else _doc.Undo(); }
        else if (ctrl && e.Key == Key.Y && !typing) _doc.Redo();
        else if (ctrl && e.Key == Key.S) _ = SaveRecipe(shift);
        else if (ctrl && e.Key == Key.O) OpenRecipe();
        else if (ctrl && e.Key == Key.E) _ = ExportGlb();
        else if (ctrl && e.Key == Key.N) OnSurprise(this, e);
        else if (!ctrl && !typing && e.Key == Key.Space) OnPlayPause(this, e);
        else if (!ctrl && !typing && e.Key == Key.F) _bridge.Frame();
        else if (ctrl && shift && e.Key == Key.I) _bridge.OpenDevTools();
        else return;
        e.Handled = true;
    }

    // ═══════════════════════════════════════════════════ viewport ══
    private void OnShading(object sender, RoutedEventArgs e)
    {
        var mode = (string)((FrameworkElement)sender).Tag;
        ShadeLit.IsChecked = mode == "lit";
        ShadeUnlit.IsChecked = mode == "unlit";
        ShadeWire.IsChecked = mode == "wire";
        _bridge.View(shading: mode);
    }

    private void OnViewToggle(object sender, RoutedEventArgs e) =>
        _bridge.View(bones: ShowBones.IsChecked == true, sockets: ShowSockets.IsChecked == true, grid: ShowGrid.IsChecked == true);

    private void PlayClip(string clip)
    {
        _ctx.CurrentClip = clip;
        ClipName.Text = clip;
        _bridge.Play(clip);
    }

    private void OnPlayPause(object sender, RoutedEventArgs e)
    {
        _playing = !_playing;
        PlayIcon.Text = _playing ? "" : "";
        _bridge.Playback(playing: _playing);
    }

    private void OnSpeed(object sender, SelectionChangedEventArgs e)
    {
        if (SpeedBox.SelectedItem is ComboBoxItem { Tag: double s }) _bridge.Playback(speed: s);
    }

    private void OnTime(double time, double duration, bool playing)
    {
        _duration = duration;
        TimeText.Text = $"{time:0.00} / {duration:0.00} s";
        if (_scrubbing) return;
        _settingTimeline = true;
        Timeline.Maximum = Math.Max(duration, 0.01);
        Timeline.Value = time;
        _settingTimeline = false;
    }

    private void OnTimelineDown(object sender, MouseButtonEventArgs e)
    {
        _scrubbing = true;
        _bridge.Playback(playing: false);
    }

    private void OnTimelineUp(object sender, MouseButtonEventArgs e)
    {
        _scrubbing = false;
        _bridge.Playback(playing: _playing);
    }

    private void OnTimelineMoved(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_settingTimeline || !_scrubbing) return;
        _bridge.Playback(time: e.NewValue);
        TimeText.Text = $"{e.NewValue:0.00} / {_duration:0.00} s";
    }

    // ═══════════════════════════════════════════════════ status ══
    private void SetStatus(string text, bool busy = false, bool error = false)
    {
        StatusText.Text = text;
        StatusDot.Fill = (Brush)FindResource(error ? "Danger" : busy ? "Logo" : "Ok");
        StatusText.Foreground = (Brush)FindResource(error ? "Danger" : "Text");
    }

    private void Toast(string text)
    {
        SetStatus(text);
        StatusDot.Fill = (Brush)FindResource("Accent");
        _toastTimer.Stop();
        _toastTimer.Start();
    }

    // ═══════════════════════════════════════════════════ chrome ══
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    private void UseDarkTitleBar()
    {
        var hwnd = new WindowInteropHelper(this).Handle;
        int on = 1;
        // 20 = DWMWA_USE_IMMERSIVE_DARK_MODE (Windows 10 20H1+); harmless where unsupported
        DwmSetWindowAttribute(hwnd, 20, ref on, sizeof(int));
    }
}
