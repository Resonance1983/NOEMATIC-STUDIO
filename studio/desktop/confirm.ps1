$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework
$message=$env:STUDIO_CONFIRM
if(!$message){throw 'missing confirmation'}
$result=[System.Windows.MessageBox]::Show($message,$(if ($env:STUDIO_RECONCILE){'Studio - reconcile confirmed usage?'}else{'Studio - allow one external request?'}),'YesNo','Warning','No')
if($result -eq 'Yes'){Write-Output 'APPROVED'}