using System;
using System.Globalization;
using System.Runtime.InteropServices;

internal static class ForegroundWindow
{
    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    private static void Main()
    {
        Console.WriteLine(GetForegroundWindow().ToInt64().ToString(CultureInfo.InvariantCulture));
    }
}
