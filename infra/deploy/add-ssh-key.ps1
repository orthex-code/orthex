# Installs the deploy key (~/.ssh/orthex_deploy.pub) on the VPS. You type the VPS root password once, here.
$pub = Get-Content "$env:USERPROFILE\.ssh\orthex_deploy.pub" -Raw
Write-Host "Connecting to root@202.155.16.206. Type the VPS password when asked (nothing shows while you type)."
$pub | ssh -o StrictHostKeyChecking=accept-new root@202.155.16.206 "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && echo KEY-INSTALLED"
