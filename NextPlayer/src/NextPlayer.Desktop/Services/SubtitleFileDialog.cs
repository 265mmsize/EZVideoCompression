using System.IO;
using Microsoft.Win32;

namespace NextPlayer.Desktop.Services;

public static class SubtitleFileDialog
{
    public static OpenFileDialog Create(string? mediaPath)
    {
        var directory = "";
        try
        {
            if (!string.IsNullOrWhiteSpace(mediaPath) && Path.IsPathFullyQualified(mediaPath))
                directory = Path.GetDirectoryName(mediaPath) ?? "";
        }
        catch (ArgumentException) { }
        // The shell falls back to its default location if this directory is no longer available.
        // Do not synchronously probe a disconnected UNC share on the WPF UI thread.
        return new OpenFileDialog {
            Title = "자막 파일 열기",
            Filter = "자막|*.srt;*.smi;*.ass;*.ssa;*.vtt|모든 파일|*.*",
            InitialDirectory = directory,
            RestoreDirectory = true,
            CheckFileExists = true,
            Multiselect = false
        };
    }
}
