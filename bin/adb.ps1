param(
  [Parameter(Mandatory=$true)][string]$Database,
  [string]$Sql,
  [string]$SqlFile,
  [string]$Mode = 'exec'
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
if ($SqlFile -and (Test-Path -LiteralPath $SqlFile)) {
  $Sql = [System.IO.File]::ReadAllText($SqlFile, [System.Text.Encoding]::UTF8)
}
$conn = New-Object System.Data.OleDb.OleDbConnection
$conn.ConnectionString = "Provider=Microsoft.ACE.OLEDB.12.0;Data Source=$Database;Persist Security Info=False;"
try {
  $conn.Open()
  $cmd = $conn.CreateCommand()
  $cmd.CommandText = $Sql
  if ($Mode -eq 'scalar') {
    $val = $cmd.ExecuteScalar()
    [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$true; value=$val } -Compress -Depth 6))
  } else {
    $da = New-Object System.Data.OleDb.OleDbDataAdapter($cmd)
    $ds = New-Object System.Data.DataSet
    $da.Fill($ds) | Out-Null
    $tables = @()
    foreach ($t in $ds.Tables) {
      $rows = @()
      foreach ($r in $t.Rows) {
        $o = @{}
        foreach ($c in $t.Columns) {
          $v = $r[$c.ColumnName]
          if ($v -is [System.DBNull]) { $o[$c.ColumnName] = $null }
          elseif ($v -is [datetime]) { $o[$c.ColumnName] = $v.ToString('yyyy-MM-dd HH:mm:ss') }
          else { $o[$c.ColumnName] = $v }
        }
        $rows += $o
      }
      $tables += ,@($rows)
    }
    [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$true; tables=$tables } -Compress -Depth 8))
  }
}
catch {
  [Console]::Out.Write((ConvertTo-Json -InputObject @{ ok=$false; error=$_.Exception.Message } -Compress -Depth 4))
}
finally {
  if ($conn.State -eq [System.Data.ConnectionState]::Open) { $conn.Close() }
  $conn.Dispose()
}
