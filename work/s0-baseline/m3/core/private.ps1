# PowerShell 7, no profile, no user-provided commands.
$ErrorActionPreference = 'Stop'
$path = $env:STUDIO_HOME
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
if ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($path)).DriveType -ne 'Fixed') { throw 'local disk required' }
if ($env:STUDIO_CREATE -eq '1' -and ![IO.Directory]::Exists($path)) {
    $policy = [Security.AccessControl.DirectorySecurity]::new()
    $policy.SetAccessRuleProtection($true,$false)
    $policy.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $identity,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
    [IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($path),$policy)
}
function Confirm-StudioOwner($entry) {
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'reparse point' }
    $acl = [IO.FileSystemAclExtensions]::GetAccessControl($entry)
    $sid = [Security.Principal.SecurityIdentifier]
    if ($acl.GetOwner($sid) -ne $identity) { throw 'different owner' }
    $rules = $acl.GetAccessRules($true,$true,$sid)
    if (!$rules.Count) { throw 'empty acl' }
    foreach ($rule in $rules) {
        if ($rule.IdentityReference -ne $identity -or $rule.AccessControlType -ne 'Allow') { throw 'shared access' }
    }
    if ($entry -is [IO.DirectoryInfo] -and (!$acl.AreAccessRulesProtected -or
        ($rules[0].InheritanceFlags -band 3) -ne 3)) { throw 'unsafe inheritance' }
}
$dir = [IO.DirectoryInfo]::new($path)
Confirm-StudioOwner $dir
foreach ($entry in $dir.GetFiles()) {
    if (!$entry.Exists) { continue }
    try { Confirm-StudioOwner $entry } catch { if ([IO.File]::Exists($entry.FullName)) { throw } }
}
$identity.Value
