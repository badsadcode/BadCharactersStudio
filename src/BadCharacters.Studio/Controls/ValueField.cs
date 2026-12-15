using System.Globalization;
using System.Windows;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using BadCharacters.Studio.Core;

namespace BadCharacters.Studio.Controls;

/// <summary>
/// A number field that replaces the web app's sliders. It's built for precision and for happy
/// accidents.
///
///  • Drag left/right on it to scrub. Shift = fine (×0.1), Ctrl = coarse (×10).
///  • Click without dragging (or Enter / F2) to type an exact value. Comma or dot both work.
///  • Mouse wheel and arrow keys step it, with the same Shift/Ctrl modifiers.
///  • Double-click the label (or the ↺) to reset.
///  • Min/Max are only the *suggested* range: they size the bar. Dragging or typing past them is
///    allowed. The bar turns orange when you're off the map.
/// </summary>
public sealed class ValueField : Grid
{
    private readonly TextBlock _label = new();
    private readonly Border _field = new();
    private readonly Rectangle _fill = new();
    private readonly TextBlock _text = new();
    private readonly TextBox _edit = new();
    private readonly Button _reset = new();

    private double _value;
    private Point _downAt;
    private double _downValue;
    private bool _dragging;
    private bool _pressed;

    public double Min { get; set; }
    public double Max { get; set; } = 1;
    public double Step { get; set; } = 0.01;
    public int Decimals { get; set; } = 2;
    public string Unit { get; set; } = "";
    public bool ShowSign { get; set; }
    /// <summary>What reset goes back to; null hides the reset button.</summary>
    public Func<double>? Default { get; set; }

    /// <summary>Raised on every change while dragging or typing.</summary>
    public event Action<double>? ValueChanged;

    private static readonly Brush FillIn = new SolidColorBrush(Color.FromArgb(0x66, 0x7C, 0x4D, 0xFF));
    private static readonly Brush FillOut = new SolidColorBrush(Color.FromArgb(0x88, 0xFF, 0x9F, 0x2E));

    public ValueField(string label)
    {
        Margin = new Thickness(0, 0, 0, 4);
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(118) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) });

        _label.Text = label;
        _label.VerticalAlignment = VerticalAlignment.Center;
        _label.TextTrimming = TextTrimming.CharacterEllipsis;
        _label.Foreground = (Brush)Application.Current.Resources["Dim"];
        _label.ToolTip = $"{label}: drag the field to scrub (Shift fine, Ctrl coarse), click to type. Double-click here to reset.";
        _label.MouseLeftButtonDown += (_, e) => { if (e.ClickCount == 2) DoReset(); };
        Children.Add(_label);

        var inner = new Grid { ClipToBounds = true };
        _fill.HorizontalAlignment = HorizontalAlignment.Left;
        _fill.Fill = FillIn;
        _fill.RadiusX = _fill.RadiusY = 4;
        inner.Children.Add(_fill);
        _text.HorizontalAlignment = HorizontalAlignment.Right;
        _text.VerticalAlignment = VerticalAlignment.Center;
        _text.Margin = new Thickness(0, 0, 8, 0);
        _text.FontFamily = new FontFamily("Consolas, Segoe UI");
        inner.Children.Add(_text);
        _edit.Visibility = Visibility.Collapsed;
        _edit.Padding = new Thickness(4, 1, 4, 1);
        _edit.HorizontalContentAlignment = HorizontalAlignment.Right;
        _edit.KeyDown += OnEditKey;
        _edit.LostKeyboardFocus += (_, _) => { if (_edit.IsVisible) Commit(); };
        inner.Children.Add(_edit);

        _field.Child = inner;
        _field.Height = 24;
        _field.CornerRadius = new CornerRadius(5);
        _field.BorderThickness = new Thickness(1);
        _field.Background = (Brush)Application.Current.Resources["Panel2"];
        _field.BorderBrush = (Brush)Application.Current.Resources["Line"];
        _field.Cursor = Cursors.SizeWE;
        _field.Focusable = true;
        _field.FocusVisualStyle = null;
        _field.MouseLeftButtonDown += OnDown;
        _field.MouseMove += OnMove;
        _field.MouseLeftButtonUp += OnUp;
        _field.MouseWheel += OnWheel;
        _field.KeyDown += OnFieldKey;
        _field.MouseEnter += (_, _) => _field.BorderBrush = (Brush)Application.Current.Resources["Accent"];
        _field.MouseLeave += (_, _) => { if (!_field.IsKeyboardFocusWithin) _field.BorderBrush = (Brush)Application.Current.Resources["Line"]; };
        _field.LostKeyboardFocus += (_, _) => _field.BorderBrush = (Brush)Application.Current.Resources["Line"];
        _field.SizeChanged += (_, _) => Redraw();
        SetColumn(_field, 1);
        Children.Add(_field);

        _reset.Content = "↺";
        _reset.Padding = new Thickness(0);
        _reset.Background = Brushes.Transparent;
        _reset.BorderBrush = Brushes.Transparent;
        _reset.Foreground = (Brush)Application.Current.Resources["Dim"];
        _reset.ToolTip = "Back to the default";
        _reset.Click += (_, _) => DoReset();
        SetColumn(_reset, 2);
        Children.Add(_reset);
    }

    public double Value
    {
        get => _value;
        set
        {
            _value = value;
            Redraw();
        }
    }

    public void SetValueFromUser(double v)
    {
        v = Math.Round(v, Math.Max(Decimals + 2, 4));
        if (v == _value) return;
        _value = v;
        Redraw();
        ValueChanged?.Invoke(v);
    }

    private void DoReset()
    {
        if (Default is not null) SetValueFromUser(Default());
    }

    private string Format(double v) =>
        (ShowSign && v > 0 ? "+" : "") + v.ToString("F" + Decimals, CultureInfo.InvariantCulture) + Unit;

    private void Redraw()
    {
        _text.Text = Format(_value);
        double w = Math.Max(_field.ActualWidth - 2, 0);
        double t = Max > Min ? (_value - Min) / (Max - Min) : 0;
        bool outside = t < 0 || t > 1;
        _fill.Width = w * Math.Clamp(t, 0, 1);
        _fill.Fill = outside ? FillOut : FillIn;
        _text.Foreground = outside ? (Brush)Application.Current.Resources["Logo"] : (Brush)Application.Current.Resources["Text"];
        _reset.Visibility = Default is not null && Math.Abs(_value - Default()) > Step / 2 ? Visibility.Visible : Visibility.Hidden;
    }

    private static double Modifier()
    {
        if (Keyboard.Modifiers.HasFlag(ModifierKeys.Shift)) return 0.1;
        if (Keyboard.Modifiers.HasFlag(ModifierKeys.Control)) return 10;
        return 1;
    }

    // ─────────────────────────────────────────────────────── scrubbing ──
    private void OnDown(object sender, MouseButtonEventArgs e)
    {
        if (_edit.IsVisible) return;
        _field.Focus();
        _pressed = true;
        _dragging = false;
        _downAt = e.GetPosition(_field);
        _downValue = _value;
        _field.CaptureMouse();
        e.Handled = true;
    }

    private void OnMove(object sender, MouseEventArgs e)
    {
        if (!_pressed) return;
        var p = e.GetPosition(_field);
        double dx = p.X - _downAt.X;
        if (!_dragging && Math.Abs(dx) < 3) return;
        _dragging = true;
        // the whole field width = the whole suggested range, so it feels like a slider…
        double perPixel = (Max - Min) / Math.Max(_field.ActualWidth, 60);
        double v = _downValue + dx * perPixel * Modifier();
        // …but snapped to steps (finer with Shift) and never clamped
        double snap = Step * (Keyboard.Modifiers.HasFlag(ModifierKeys.Shift) ? 0.1 : 1);
        SetValueFromUser(Math.Round(v / snap) * snap);
    }

    private void OnUp(object sender, MouseButtonEventArgs e)
    {
        if (!_pressed) return;
        _pressed = false;
        _field.ReleaseMouseCapture();
        if (!_dragging) BeginEdit();
        _dragging = false;
    }

    private void OnWheel(object sender, MouseWheelEventArgs e)
    {
        SetValueFromUser(_value + Math.Sign(e.Delta) * Step * Modifier());
        e.Handled = true;
    }

    private void OnFieldKey(object sender, KeyEventArgs e)
    {
        switch (e.Key)
        {
            case Key.Right or Key.Up: SetValueFromUser(_value + Step * Modifier()); break;
            case Key.Left or Key.Down: SetValueFromUser(_value - Step * Modifier()); break;
            case Key.Enter or Key.F2: BeginEdit(); break;
            case Key.Back or Key.Delete: DoReset(); break;
            default: return;
        }
        e.Handled = true;
    }

    // ───────────────────────────────────────────────────────── typing ──
    private void BeginEdit()
    {
        _edit.Text = _value.ToString("0.####", CultureInfo.InvariantCulture);
        _edit.Visibility = Visibility.Visible;
        _text.Visibility = Visibility.Hidden;
        _edit.Focus();
        _edit.SelectAll();
    }

    private void OnEditKey(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Commit(); _field.Focus(); e.Handled = true; }
        else if (e.Key == Key.Escape) { EndEdit(); _field.Focus(); e.Handled = true; }
    }

    private void Commit()
    {
        if (RecipeDocument.TryParseNumber(StripUnit(_edit.Text), out var v)) SetValueFromUser(v);
        EndEdit();
    }

    private string StripUnit(string s) => Unit.Length > 0 ? s.Replace(Unit.Trim(), "") : s;

    private void EndEdit()
    {
        _edit.Visibility = Visibility.Collapsed;
        _text.Visibility = Visibility.Visible;
    }

    // ────────────────────────────────────────────────── accessibility ──
    protected override AutomationPeer OnCreateAutomationPeer() => new Peer(this);

    /// <summary>Shows the field to screen readers and UI automation as a labelled number they can read and set.</summary>
    private sealed class Peer(ValueField owner) : FrameworkElementAutomationPeer(owner), IRangeValueProvider
    {
        public override object? GetPattern(PatternInterface p) => p == PatternInterface.RangeValue ? this : base.GetPattern(p);
        protected override AutomationControlType GetAutomationControlTypeCore() => AutomationControlType.Spinner;
        protected override string GetClassNameCore() => nameof(ValueField);
        protected override string GetNameCore() => owner._label.Text;
        public double Value => owner.Value;
        public bool IsReadOnly => !owner.IsEnabled;
        // not a limit here: values outside the suggested range are allowed (see above)
        public double Minimum => double.MinValue;
        public double Maximum => double.MaxValue;
        public double SmallChange => owner.Step;
        public double LargeChange => owner.Step * 10;
        public void SetValue(double value)
        {
            if (!owner.IsEnabled) throw new System.Windows.Automation.ElementNotEnabledException();
            owner.SetValueFromUser(value);
        }
    }
}
