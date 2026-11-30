using System.ComponentModel;
using System.Globalization;
using System.Windows;
using System.Windows.Data;
using System.Windows.Media;
using LamAcars.App.Services;
using LamAcars.Core.Api;

namespace LamAcars.App;

public partial class MainWindow : Window
{
    private readonly AcarsController _controller;

    public MainWindow(AcarsController controller, AppLog log)
    {
        InitializeComponent();
        _controller = controller;
        DataContext = controller;
        foreach (var line in log.Recent) LogList.Items.Add(line);
        log.Line += line => Dispatcher.InvokeAsync(() =>
        {
            LogList.Items.Add(line);
            while (LogList.Items.Count > 300) LogList.Items.RemoveAt(0);
            LogList.ScrollIntoView(line);
        });
    }

    /// <summary>Cerrar la ventana la oculta: el conector sigue en la bandeja.</summary>
    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = true;
        Hide();
        base.OnClosing(e);
    }

    private async void Link_Click(object sender, RoutedEventArgs e) => await _controller.LinkAsync();

    private async void Refresh_Click(object sender, RoutedEventArgs e) => await _controller.RefreshAsync();

    private void Update_Click(object sender, RoutedEventArgs e) => _controller.OpenUpdatePage();

    private async void CheckUpdate_Click(object sender, RoutedEventArgs e) => await _controller.CheckUpdateAsync();

    private void AlwaysOnTop_Click(object sender, RoutedEventArgs e) => _controller.AlwaysOnTop = !_controller.AlwaysOnTop;

    private async void InstallUpdate_Click(object sender, RoutedEventArgs e)
    {
        if (_controller.InFlight)
        {
            MessageBox.Show("Hay un vuelo en curso. Termínalo o abandónalo antes de actualizar el conector.",
                "LAM ACARS", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var pending = _controller.Pending > 0
            ? $"\n\nHay {_controller.Pending} dato(s) pendientes de enviar: se guardan y la versión nueva los envía al abrirse."
            : string.Empty;
        if (MessageBox.Show($"Se descargará la versión {_controller.Update?.Version}, LAM ACARS se cerrará y se abrirá ya actualizado.{pending}\n\n¿Continuar?",
                "Actualizar LAM ACARS", MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes)
            await _controller.InstallUpdateAsync();
    }

    private void EnablePmdg_Click(object sender, RoutedEventArgs e)
    {
        if (MessageBox.Show("Se agregará [SDK] EnableDataBroadcast=1 a las opciones de tus aviones PMDG (se guarda una copia .lam-backup). " +
                            "Así ACARS lee el freno, el tren, los flaps y la variante directo del avión. ¿Continuar?",
                "LAM ACARS", MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes)
            _controller.EnablePmdgSdk();
    }

    private void Unlink_Click(object sender, RoutedEventArgs e)
    {
        if (_controller.InFlight)
        {
            // Sin el vínculo, el resto del vuelo no llegaría a LAM.
            MessageBox.Show("Hay un vuelo en curso. Termínalo o abandónalo antes de olvidar este equipo: sin el vínculo, el resto del vuelo no llegaría a LAM.",
                "Olvidar este equipo", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var pending = _controller.Pending > 0
            ? $"\n• Hay {_controller.Pending} dato(s) sin enviar: se quedan guardados en esta PC y se envían cuando vuelvas a vincular el equipo con tu cuenta."
            : string.Empty;
        var message =
            "¿Seguro que quieres olvidar este equipo?\n\n" +
            "Qué pasará:\n" +
            "• Esta PC borra el permiso de tu cuenta para enviar vuelos a LAM.\n" +
            "• Ya no verás tus reservas ni podrás iniciar vuelos con este conector.\n" +
            "• Tus vuelos, PIREP y reservas en la web no se borran." +
            pending + "\n\n" +
            "Para recuperar el acceso:\n" +
            "1. Pulsa «Vincular este equipo»: aparece un código.\n" +
            "2. En la web, entra a Settings → Dispositivos ACARS y escribe el código en «Vincular equipo» (vence en 10 minutos).\n" +
            "3. El conector se vuelve a conectar solo con tu cuenta.\n\n" +
            "Si ya no usarás esta PC, revócala también en Settings → Dispositivos ACARS.";
        if (MessageBox.Show(message, "Olvidar este equipo", MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) == MessageBoxResult.Yes)
            _controller.Unlink();
    }

    private async void Start_Click(object sender, RoutedEventArgs e)
    {
        if (FlightList.SelectedItem is not FlightInfo flight)
        {
            MessageBox.Show("Elige un vuelo de la lista.", "LAM ACARS", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        if (!flight.HasOfp)
        {
            MessageBox.Show("Primero importa el plan de SimBrief en la web (My Flights).", "LAM ACARS", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        try
        {
            await _controller.StartFlightAsync(flight);
        }
        catch (InvalidOperationException ex)
        {
            MessageBox.Show(ex.Message, "No se pudo iniciar", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private void Finish_Click(object sender, RoutedEventArgs e)
    {
        if (MessageBox.Show("¿Terminar el vuelo ahora? Úsalo si ya estás en la posición de llegada.",
                "LAM ACARS", MessageBoxButton.YesNo, MessageBoxImage.Question) == MessageBoxResult.Yes)
            _controller.FinishFlight(completed: true);
    }

    private void Abort_Click(object sender, RoutedEventArgs e)
    {
        if (MessageBox.Show("El vuelo se cancelará y la aeronave quedará disponible. ¿Abandonar?",
                "LAM ACARS", MessageBoxButton.YesNo, MessageBoxImage.Warning) == MessageBoxResult.Yes)
            _controller.FinishFlight(completed: false);
    }
}

public sealed class BoolToVisibility : IValueConverter
{
    public bool Invert { get; set; }

    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) =>
        (value is true) ^ Invert ? Visibility.Visible : Visibility.Collapsed;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) => Binding.DoNothing;
}

public sealed class StatusBrush : IValueConverter
{
    private static readonly Brush On = new SolidColorBrush(Color.FromRgb(0x2E, 0xC4, 0x8A));
    private static readonly Brush Off = new SolidColorBrush(Color.FromRgb(0xE0, 0xA1, 0x2B));

    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) => value is true ? On : Off;

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) => Binding.DoNothing;
}

public sealed class YesNo : IValueConverter
{
    public static readonly YesNo Instance = new();

    public object Convert(object value, Type targetType, object parameter, CultureInfo culture) => value is true ? "sí" : "falta importarlo";

    public object ConvertBack(object value, Type targetType, object parameter, CultureInfo culture) => Binding.DoNothing;
}
