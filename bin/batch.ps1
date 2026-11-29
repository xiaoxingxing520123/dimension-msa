param(
  [Parameter(Mandatory=$true)][string]$Database,
  [Parameter(Mandatory=$true)][string]$SqlFile
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$conn = New-Object System.Data.OleDb.OleDbConnection
$conn.ConnectionString = "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$Database;Persist Security Info=False;"
$results = @()
try {
  $conn.Open()
  $lines = [System.IO.File]::ReadAllLines($SqlFile, [System.Text.Encoding]::UTF8)
  foreach ($line in $lines) {
    $sql = $line.Trim()
    if (-not $sql -or $sql.StartsWith('--')) { continue }
    # 幂等插入指令：IDEMPOTENT@@@表名@@@判重字段@@@判重值@@@INSERT语句
    if ($sql.StartsWith('IDEMPOTENT@@@')) {
      $sep = [string[]]@('@@@')
      $parts = $sql.Split($sep, 5, [System.StringSplitOptions]::None)
      $table = $parts[1].Trim()
      $keyField = $parts[2].Trim()
      $keyValue = $parts[3].Replace("'", "''")
      try {
        $chk = $conn.CreateCommand()
        $chk.CommandText = "SELECT COUNT(*) FROM [$table] WHERE [$keyField]='$keyValue'"
        $exists = $chk.ExecuteScalar()
        if ([int]$exists -gt 0) {
          $results += @{ ok=$true; skipped=$true; sql=$table + '/' + $keyValue }
          continue
        }
        $sql = $parts[4]
      } catch {
        $results += @{ ok=$false; error=$_.Exception.Message; sql='check ' + $table }
        continue
      }
    }
    try {
      $cmd = $conn.CreateCommand()
      $cmd.CommandText = $sql
      $cmd.ExecuteNonQuery() | Out-Null
      $results += @{ ok=$true; sql=$sql.Substring(0,[Math]::Min(60,$sql.Length)) }
    } catch {
      $results += @{ ok=$false; error=$_.Exception.Message; sql=$sql.Substring(0,[Math]::Min(60,$sql.Length)) }
    }
  }
  [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$true; results=$results } -Compress -Depth 6))
}
catch {
  [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$false; error=$_.Exception.Message } -Compress))
}
finally {
  if ($conn.State -eq [System.Data.ConnectionState]::Open) { $conn.Close() }
  $conn.Dispose()
}
