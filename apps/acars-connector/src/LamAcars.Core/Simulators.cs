namespace LamAcars.Core;

/// <summary>Simuladores con los que trabaja el conector.</summary>
public enum SimVersion
{
    Msfs2020,
    Msfs2024,
}

/// <summary>
/// Qué simulador está abierto y qué SimConnect.dll le corresponde.
///
/// Las DLL de SimConnect no son compatibles hacia atrás: la del SDK de MSFS 2024
/// no está soportada contra MSFS 2020. El paquete lleva las dos: la de 2024 junto
/// a LamAcars.exe (como siempre, para que las actualizaciones no la muevan) y la
/// de 2020 en la carpeta msfs2020. El conector ve qué proceso del simulador está
/// corriendo y carga la que toca; una vez cargada no se puede cambiar sin reiniciar.
/// </summary>
public static class Simulators
{
    /// <summary>Proceso de MSFS 2020 (Microsoft Store y Steam), sin «.exe».</summary>
    public const string Msfs2020Process = "FlightSimulator";

    /// <summary>Proceso de MSFS 2024 (Microsoft Store y Steam), sin «.exe».</summary>
    public const string Msfs2024Process = "FlightSimulator2024";

    public static readonly IReadOnlyList<string> ProcessNames = new[] { Msfs2024Process, Msfs2020Process };

    /// <summary>El simulador según los procesos abiertos (nombres sin «.exe»); null si no hay ninguno. Si estuvieran los dos, gana 2024.</summary>
    public static SimVersion? Detect(IEnumerable<string> runningProcesses)
    {
        var names = new HashSet<string>(runningProcesses.Select(n => n.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? n[..^4] : n),
            StringComparer.OrdinalIgnoreCase);
        if (names.Contains(Msfs2024Process)) return SimVersion.Msfs2024;
        if (names.Contains(Msfs2020Process)) return SimVersion.Msfs2020;
        return null;
    }

    /// <summary>Ruta de la SimConnect.dll del simulador, relativa a la carpeta de LamAcars.exe.</summary>
    public static string LibraryPath(SimVersion version) =>
        version == SimVersion.Msfs2020 ? Path.Combine("msfs2020", "SimConnect.dll") : "SimConnect.dll";

    /// <summary>«MSFS 2020» o «MSFS 2024».</summary>
    public static string Label(SimVersion version) => version == SimVersion.Msfs2020 ? "MSFS 2020" : "MSFS 2024";

    /// <summary>Valor que viaja a la web: «msfs2020» o «msfs2024».</summary>
    public static string Wire(SimVersion version) => version == SimVersion.Msfs2020 ? "msfs2020" : "msfs2024";
}
