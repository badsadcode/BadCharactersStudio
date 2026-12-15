using System.IO;
using System.Reflection;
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
    /// <summary>"· build 2026-12-15 20:10" in EXEs made by make-exe.ps1, empty in developer builds</summary>
    private static readonly string BuildTag = typeof(MainWindow).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .FirstOrDefault(a => a.Key == "BuildStamp")?.Value is { Length: > 0 } stamp ? $" · build {stamp}" : "";

    private readonly RecipeDocument _doc = new();
    private readonly CoreBridge _bridge;
    private readonly StudioContext _ctx;
    private readonly RigSession _rig;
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
    private static readonly string RigAutosavePath = Path.Combine(AppData, "last.badrig.json");
    /// <summary>The view to come back to, for placing markers and for watching animations.</summary>
    private string _placingView = "split";
    private string _watchingView = "3d";
    private bool _settingView;
    /// <summary>The first preview of a model walks; after that it keeps the clip you picked.</summary>
    private bool _previewed;

    public MainWindow()
    {
        InitializeComponent();
        _bridge = new CoreBridge(Viewport);
        _rig = new RigSession(_bridge);
        _ctx = new StudioContext
        {
            Rig = _rig,
            Doc = _doc,
            Bridge = _bridge,
            Toast = Toast,
            PlayClip = PlayClip,
        };

        foreach (var s in new[] { 0.1, 0.25, 0.5, 1.0, 1.5, 2.0 }) SpeedBox.Items.Add(new ComboBoxItem { Content = $"{s:0.##}×", Tag = s });
        SpeedBox.SelectedIndex = 3;

        _doc.Changed += OnRecipeChanged;
        _bridge.Ready += OnCoreReady;
        // (a toast that's still up says something more useful)
        _bridge.Building += () => { if (!_toastTimer.IsEnabled) SetStatus("Building…", busy: true); };
        _bridge.Built += OnBuilt;
        _bridge.Time += OnTime;
        _bridge.RigMarkers += _rig.OnMarkers;
        _bridge.RigSelected += _rig.OnSelected;
        // (after this message is done: a file dialog can't open inside a browser event)
        _bridge.Shortcut += (key, ctrl, shift) => Dispatcher.BeginInvoke(() => RunShortcut(key, ctrl, shift));
        _bridge.FileDropped += OpenPath;
        _rig.Changed += OnRigChanged;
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
        await RestoreCharacter(catalog);
        // a file dropped on the EXE, or "Open with"
        if (Environment.GetCommandLineArgs().Skip(1).FirstOrDefault(File.Exists) is { } file) OpenPath(Path.GetFullPath(file));
    }

    /// <summary>Pick up where you left off; otherwise the first preset.</summary>
    private async Task RestoreCharacter(Catalog catalog)
    {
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
            ("", "Export", new ExportPage(_ctx, Export, () => SaveRecipe(saveAs: true), () => SaveRig(saveAs: true))),
            ("", "Rigging", new RiggingPage(_ctx, new RiggingPage.Actions(
                ChooseModel: ChooseModel, OpenRig: () => Open("BadCharacters rig (*.badrig.json)|*.badrig.json"), SaveRig: () => SaveRig(saveAs: false),
                Export: () => _ = Export(), Preview: PreviewRig, Place: () => _rig.SetPlacing(true),
                LastModel: () => _rig.Loaded ? null : RigSession.ModelNameOf(RigAutosavePath),
                ContinueLast: () => _ = LoadRig(() => _rig.OpenRig(RigAutosavePath, isAutosave: true)),
                Run: work => _ = RunRig(work)))),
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
        // the pages about a generated character show it; Rigging shows your model; Animations and
        // Export stay with whichever you were working on
        if (page is CharacterPage or BodyPage or ClothingPage) SetSubject(model: false);
        else if (page is RiggingPage && _rig.Loaded) SetSubject(model: true);
        else if (_ctx.ModelActive) _rig.SetPlacing(false);
        page.Sync();
    }

    // ═══════════════════════════════════════════════ your own model ══
    private void SetSubject(bool model)
    {
        if (_ctx.ModelActive == model) return;
        _ctx.ModelActive = model;
        InfoTitle.Text = model ? "Model info" : "Character info";
        OutfitCard.Visibility = model ? Visibility.Collapsed : Visibility.Visible;
        _bridge.Subject(model);
        if (!model) _bridge.ShowRecipe(_doc.Root, frame: true);
        ApplyView();
        RefreshChrome();
    }

    private bool PlacingNow => _ctx.ModelActive && _rig.Placing;
    private bool _wasPlacing;

    private void OnRigChanged()
    {
        if (_wasPlacing != PlacingNow) ApplyView();
        ClipName.Text = PlacingNow ? "Placing markers" : _ctx.CurrentClip;
        _current?.Sync();
        RefreshChrome();
    }

    private void ChooseModel() => Open("glTF binary (*.glb)|*.glb");

    private Task OpenModel(string path) => LoadRig(() => _rig.OpenModel(path));

    /// <summary>Load a model (fresh, or from a saved rig) and show it on the Rigging page.</summary>
    private async Task LoadRig(Func<Task> load)
    {
        ShowPage<RiggingPage>();
        if (!await RunRig(load)) return;
        _previewed = false;
        SetSubject(model: true);
        _rig.SetPlacing(true);
        ApplyView();
        _current?.Sync();
        Toast($"Loaded {Path.GetFileName(_rig.ModelPath)}");
    }

    /// <summary>Anything that reads the model again: reports a failure instead of losing it.</summary>
    private async Task<bool> RunRig(Func<Task> work)
    {
        try
        {
            SetStatus("Reading the model…", busy: true);
            await work();
            return true;
        }
        catch (Exception ex)
        {
            _rig.Fail("Couldn't use that model: " + ex.Message.Split('\n')[0]);
            SetStatus(_rig.Error!, error: true);
            return false;
        }
    }

    private void PreviewRig()
    {
        if (!_previewed) PlayClip("Walk");
        _previewed = true;
        _rig.SetPlacing(false);
    }

    private void SaveRig(bool saveAs)
    {
        var path = _rig.FilePath;
        if (saveAs || path is null)
        {
            var dlg = new SaveFileDialog
            {
                Title = "Save rig",
                Filter = "BadCharacters rig (*.badrig.json)|*.badrig.json",
                FileName = _rig.Name + ".badrig.json",
                InitialDirectory = Path.GetDirectoryName(_rig.ModelPath),
            };
            if (dlg.ShowDialog(this) != true) return;
            path = dlg.FileName;
        }
        _rig.Save(path);
        Toast($"Saved {Path.GetFileName(path)}");
    }

    private async Task ExportRig()
    {
        var dlg = new SaveFileDialog
        {
            Title = "Export rigged model",
            Filter = "glTF binary (*.glb)|*.glb",
            FileName = _rig.Name + "_rigged.glb",
            InitialDirectory = LastFolder(),
        };
        if (dlg.ShowDialog(this) != true) return;
        if (string.Equals(Path.GetFullPath(dlg.FileName), Path.GetFullPath(_rig.ModelPath), StringComparison.OrdinalIgnoreCase))
        {
            SetStatus("That's your original model: pick another name, so it isn't overwritten", error: true);
            return;
        }
        SetStatus("Exporting… (all the clips: give it a few seconds)", busy: true);
        try
        {
            var bytes = await _bridge.RigExport(_rig.Clips);
            await File.WriteAllBytesAsync(dlg.FileName, bytes);
            RememberFolder(dlg.FileName);
            Toast($"Exported {Path.GetFileName(dlg.FileName)} ({bytes.Length / 1024:N0} KB)");
        }
        catch (Exception ex)
        {
            SetStatus("Export failed: " + ex.Message.Split('\n')[0], error: true);
        }
    }

    private Task Export() => _ctx.ModelActive ? ExportRig() : ExportGlb();

    /// <summary>Title, undo buttons and export summary for whatever is being worked on.</summary>
    private void RefreshChrome()
    {
        bool m = _ctx.ModelActive;
        UndoButton.IsEnabled = m ? _rig.CanUndo : _doc.CanUndo;
        RedoButton.IsEnabled = m ? _rig.CanRedo : _doc.CanRedo;
        var (name, dirty, file) = m ? (_rig.Name, _rig.IsDirty, _rig.FilePath) : (_doc.Name, _doc.IsDirty, _doc.FilePath);
        Title = $"BadCharacters Studio · {name}{(dirty ? " •" : "")}{(file is null ? "" : " · " + Path.GetFileName(file))}{BuildTag}";
        RefreshExportSummary();
    }

    private void ShowPage<T>() where T : StudioPage => _pages.FirstOrDefault(p => p.Page is T).Button?.SetCurrentValue(System.Windows.Controls.Primitives.ToggleButton.IsCheckedProperty, true);

    // ═══════════════════════════════════════════ recipe → everything ══
    private void OnRecipeChanged(RecipeChange change)
    {
        if (change.Path is null) _hidden.Clear();
        if (!_ctx.ModelActive) _bridge.ShowRecipe(_doc.Root, change.Frame);
        _current?.Sync(change.Source);
        RefreshLayers();
        RefreshChrome();
    }

    private void OnBuilt(BuildStats s, string[] clips, string clip, bool model)
    {
        if (model != _ctx.ModelActive) return;
        bool clipsChanged = !clips.SequenceEqual(_ctx.Clips);
        _ctx.Clips = clips;
        if (!PlacingNow) _ctx.CurrentClip = clip;
        ClipName.Text = PlacingNow ? "Placing markers" : clip;
        InfoName.Text = s.Name;
        int hidden = s.Unoptimized > 0 ? (int)Math.Round((1 - (double)s.Triangles / s.Unoptimized) * 100) : 0;
        InfoTris.Text = $"Triangles: {s.Triangles:N0}" + (model ? "" : $"  ({hidden}% hidden/redundant removed)");
        InfoBones.Text = $"Bones: {s.Bones}   Morphs: {s.Morphs}";
        InfoClips.Text = $"Clips: {s.Clips}";
        InfoHeight.Text = $"Height: {s.Height:0.00} m";
        InfoBuild.Text = $"{(model ? "Rigged" : "Generated")} in {s.GenMs:0} ms";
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
        int clips = _ctx.ExportClips?.Count ?? _ctx.Clips.Length;
        if (_ctx.ModelActive)
        {
            ExportSummary.Text = $"{_rig.Name}, rigged · GLB (glTF 2.0) · {clips} clips";
            return;
        }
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
        Title = $"BadCharacters Studio · {_doc.Name} · {Path.GetFileName(path)}{BuildTag}";
        Toast($"Saved {Path.GetFileName(path)}");
        return Task.CompletedTask;
    }

    private const string OpenFilter = "Everything the Studio opens|*.badchar.json;*.badrig.json;*.glb|BadCharacters recipe (*.badchar.json;*.json)|*.badchar.json;*.json|BadCharacters rig (*.badrig.json)|*.badrig.json|Model to rig (*.glb)|*.glb";

    private void Open(string filter = OpenFilter)
    {
        var dlg = new OpenFileDialog { Title = "Open", Filter = filter, InitialDirectory = LastFolder() };
        if (dlg.ShowDialog(this) != true) return;
        RememberFolder(dlg.FileName);
        OpenPath(dlg.FileName);
    }

    /// <summary>A recipe, a saved rig or a model to rig: from the dialog, or dropped on the viewport.</summary>
    private void OpenPath(string path)
    {
        if (path.EndsWith(".glb", StringComparison.OrdinalIgnoreCase)) _ = OpenModel(path);
        else if (path.EndsWith(".badrig.json", StringComparison.OrdinalIgnoreCase)) _ = LoadRig(() => _rig.OpenRig(path));
        else if (path.EndsWith(".json", StringComparison.OrdinalIgnoreCase)) OpenRecipe(path);
        else SetStatus($"The Studio can't open {Path.GetFileName(path)}: it takes .glb models, .badchar.json and .badrig.json", error: true);
    }

    private void OpenRecipe(string path)
    {
        try
        {
            var json = File.ReadAllText(path);
            ShowPage<CharacterPage>();
            _doc.Load(json, path);
            _ctx.Baseline = _doc.Clone();
            Toast($"Opened {Path.GetFileName(path)}");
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
            if (_rig.Loaded) File.WriteAllText(RigAutosavePath, _rig.ToJson(RigAutosavePath));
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
    private void OnSurprise(object sender, RoutedEventArgs e)
    {
        if (_ctx.ModelActive) ShowPage<CharacterPage>();
        _ = _ctx.ApplyOp(new { kind = "surprise", seed = Random.Shared.Next(1, 1_000_000) }, frame: true);
    }
    private void OnOpen(object sender, RoutedEventArgs e) => Open();
    private void OnSave(object sender, RoutedEventArgs e) => Save(saveAs: Keyboard.Modifiers.HasFlag(ModifierKeys.Shift));
    private void OnExport(object sender, RoutedEventArgs e) => _ = Export();
    private void OnUndo(object sender, RoutedEventArgs e) => Undo();
    private void OnRedo(object sender, RoutedEventArgs e) => Redo();
    private void Undo() { if (_ctx.ModelActive) _rig.Undo(); else _doc.Undo(); }
    private void Redo() { if (_ctx.ModelActive) _rig.Redo(); else _doc.Redo(); }
    private void Save(bool saveAs) { if (_ctx.ModelActive) SaveRig(saveAs); else _ = SaveRecipe(saveAs); }
    private void OnFrame(object sender, RoutedEventArgs e) => _bridge.Frame();

    private void OnKey(object sender, KeyEventArgs e)
    {
        e.Handled = RunShortcut(e.Key, Keyboard.Modifiers.HasFlag(ModifierKeys.Control), Keyboard.Modifiers.HasFlag(ModifierKeys.Shift), Keyboard.FocusedElement is TextBox);
    }

    private bool RunShortcut(Key key, bool ctrl, bool shift, bool typing = false)
    {
        if (ctrl && key == Key.Z && !typing) { if (shift) Redo(); else Undo(); }
        else if (ctrl && key == Key.Y && !typing) Redo();
        else if (ctrl && key == Key.S) Save(shift);
        else if (ctrl && key == Key.O) Open();
        else if (ctrl && key == Key.E) _ = Export();
        else if (ctrl && key == Key.N) OnSurprise(this, new RoutedEventArgs());
        else if (!ctrl && !typing && key == Key.Space) OnPlayPause(this, new RoutedEventArgs());
        else if (!ctrl && !typing && key == Key.F) _bridge.Frame();
        else if (ctrl && shift && key == Key.I) _bridge.OpenDevTools();
        else return false;
        return true;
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

    private void OnViewMode(object sender, SelectionChangedEventArgs e)
    {
        if (_ctx is null || _settingView || ViewBox.SelectedItem is not ComboBoxItem { Tag: string mode }) return;
        if (PlacingNow) _placingView = mode; else _watchingView = mode;
        _bridge.Camera(mode);
    }

    /// <summary>Flat views for placing markers, the free camera for watching, or whatever you last chose for each.</summary>
    private void ApplyView()
    {
        _wasPlacing = PlacingNow;
        var mode = PlacingNow ? _placingView : _watchingView;
        _settingView = true;
        ViewBox.SelectedItem = ViewBox.Items.Cast<ComboBoxItem>().First(i => (string)i.Tag == mode);
        _settingView = false;
        _bridge.Camera(mode);
    }

    private void OnViewToggle(object sender, RoutedEventArgs e) =>
        _bridge.View(bones: ShowBones.IsChecked == true, sockets: ShowSockets.IsChecked == true, grid: ShowGrid.IsChecked == true);

    private void PlayClip(string clip)
    {
        _ctx.CurrentClip = clip;
        ClipName.Text = PlacingNow ? "Placing markers" : clip;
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
