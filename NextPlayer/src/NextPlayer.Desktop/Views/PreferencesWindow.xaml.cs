using System.Windows;
using NextPlayer.Desktop.ViewModels;
namespace NextPlayer.Desktop.Views;
public partial class PreferencesWindow : Window
{
    public PreferencesWindow(PreferencesViewModel viewModel)
    {
        InitializeComponent(); DataContext = viewModel;
        viewModel.CloseRequested += Close;
        Closing += (_, e) => { if (viewModel.IsBusy) e.Cancel = true; };
        Closed += (_, _) => viewModel.CloseRequested -= Close;
    }
}
