using Microsoft.Win32;
using NextPlayer.Contracts;
using System.Windows;
namespace NextPlayer.Desktop.Services;

public sealed class WpfDispatcher : IUiDispatcher
{
    public void Post(Action action)
    {
        var dispatcher = System.Windows.Application.Current.Dispatcher;
        if (dispatcher.HasShutdownStarted) return;
        if (dispatcher.CheckAccess()) action(); else dispatcher.BeginInvoke(action);
    }
}
public sealed class WindowsFilePicker : IFilePicker
{
    public Task<IReadOnlyList<string>> PickFilesAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var dialog = new OpenFileDialog
        {
            Title = "미디어 파일 열기",
            Multiselect = true,
            Filter = "지원 대상 미디어|*.mp4;*.mkv;*.avi;*.mov;*.wmv;*.webm;*.flv;*.mpeg;*.mpg;*.ts;*.m2ts;*.mp3;*.aac;*.wav;*.flac;*.ogg;*.opus;*.m4a|모든 파일|*.*"
        };
        IReadOnlyList<string> result = dialog.ShowDialog(System.Windows.Application.Current.MainWindow) == true ? dialog.FileNames : [];
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(result);
    }
    public Task<string?> PickFolderAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var dialog = new OpenFolderDialog { Title = "미디어 폴더 열기" };
        var result = dialog.ShowDialog(System.Windows.Application.Current.MainWindow) == true ? dialog.FolderName : null;
        cancellationToken.ThrowIfCancellationRequested(); return Task.FromResult(result);
    }
}
