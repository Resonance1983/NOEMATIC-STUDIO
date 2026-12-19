# Verify actual access rules without creating accounts or changing the ACL.
$ErrorActionPreference = 'Stop'
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
$other = [Security.Principal.SecurityIdentifier]::new('S-1-5-21-100-200-300-400')
$entries = @((Get-Item -LiteralPath $env:STUDIO_HOME)) + @(Get-ChildItem -Force -LiteralPath $env:STUDIO_HOME)
if ($entries.Count -lt 2) { throw 'missing state' }
foreach ($entry in $entries) {
    $acl = Get-Acl -LiteralPath $entry.FullName
    if ($entry.PSIsContainer -and !$acl.AreAccessRulesProtected) { throw 'inherits public permissions' }
    $rules = $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
    # For this intentionally narrow DACL, a single unconditional owner ACE
    # precludes grants through other principals, including membership in groups.
    if ($rules.Count -ne 1 -or $rules[0].IdentityReference -ne $me -or
        $rules[0].AccessControlType -ne 'Allow' -or $rules[0].IdentityReference -eq $other) {
        throw 'unexpected discretionary access'
    }
}
'owner-only'
