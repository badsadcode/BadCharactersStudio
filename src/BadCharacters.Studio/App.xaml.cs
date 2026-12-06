using System.Windows;

namespace BadCharacters.Studio;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        // a crash should say what happened, not just vanish
        DispatcherUnhandledException += (_, ex) =>
        {
            MessageBox.Show(ex.Exception.ToString(), "BadCharacters Studio: something broke", MessageBoxButton.OK, MessageBoxImage.Error);
            ex.Handled = true;
        };
        base.OnStartup(e);
    }
}
