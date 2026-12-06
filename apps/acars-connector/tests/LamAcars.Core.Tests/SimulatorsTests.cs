using LamAcars.Core;
using Xunit;

namespace LamAcars.Core.Tests;

public class SimulatorsTests
{
    [Fact]
    public void Detecta_MSFS_2024_por_su_proceso()
    {
        Assert.Equal(SimVersion.Msfs2024, Simulators.Detect(new[] { "explorer", "FlightSimulator2024" }));
    }

    [Fact]
    public void Detecta_MSFS_2020_por_su_proceso_sin_importar_mayusculas_ni_exe()
    {
        Assert.Equal(SimVersion.Msfs2020, Simulators.Detect(new[] { "flightsimulator.exe" }));
    }

    [Fact]
    public void Sin_simulador_abierto_no_detecta_nada()
    {
        Assert.Null(Simulators.Detect(new[] { "explorer", "chrome", "FlightSimulatorLauncher" }));
    }

    [Fact]
    public void Con_los_dos_abiertos_gana_2024()
    {
        Assert.Equal(SimVersion.Msfs2024, Simulators.Detect(new[] { "FlightSimulator", "FlightSimulator2024" }));
    }

    [Fact]
    public void Cada_simulador_usa_su_propia_SimConnect()
    {
        Assert.Equal("SimConnect.dll", Simulators.LibraryPath(SimVersion.Msfs2024));
        Assert.Equal(Path.Combine("msfs2020", "SimConnect.dll"), Simulators.LibraryPath(SimVersion.Msfs2020));
        Assert.Equal("msfs2020", Simulators.Wire(SimVersion.Msfs2020));
        Assert.Equal("MSFS 2024", Simulators.Label(SimVersion.Msfs2024));
    }
}
