#!/bin/sh
# Prepara um servidor novo (Ubuntu 24.04, Oracle Cloud ou AWS) e sobe o sistema. Rodar uma vez, como ubuntu:
#   curl -fsSL https://raw.githubusercontent.com/andretristao/base-nexo-gov./main/deploy/servidor/instalar.sh | sh
set -e
REPO=${REPO:-https://github.com/andretristao/base-nexo-gov.}
RAMO=${RAMO:-main}
DIR=/opt/nexo-gov

echo "== 1/6 Memória extra (swap de 4 GB) para a montagem do sistema"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "== 2/6 Docker, AWS CLI (para o backup em bucket) e portas 80/443"
# As imagens Ubuntu da Oracle vêm com o firewall interno fechado para tudo menos SSH.
if sudo iptables -S INPUT 2>/dev/null | grep -q "REJECT"; then
  for porta in 80 443; do
    sudo iptables -C INPUT -p tcp --dport $porta -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 -p tcp --dport $porta -j ACCEPT
  done
  sudo iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 -p udp --dport 443 -j ACCEPT
  command -v netfilter-persistent >/dev/null && sudo netfilter-persistent save >/dev/null 2>&1 || true
fi
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-v2 git openssl >/dev/null
sudo usermod -aG docker "$USER"
command -v aws >/dev/null || sudo snap install aws-cli --classic >/dev/null

echo "== 3/6 Código do sistema"
if [ ! -d "$DIR/.git" ]; then
  sudo mkdir -p "$DIR" && sudo chown "$USER" "$DIR"
  git clone -q --branch "$RAMO" "$REPO" "$DIR"
fi
cd "$DIR/deploy/servidor"

echo "== 4/6 Chaves e endereços"
[ -f .env ] || sh gerar-env.sh < /dev/tty

echo "== 5/6 Subindo (a primeira vez leva de 10 a 20 minutos)"
sudo docker compose up -d --build
echo "Esperando o banco e a autenticação ficarem prontos..."
for i in $(seq 1 60); do
  sudo docker compose ps auth | grep -q healthy && sudo docker compose ps storage | grep -q healthy && break
  sleep 5
done
sudo sh aplicar-migracoes.sh

echo "== 6/6 Backup diário do banco às 3h (Brasília) para o S3"
( sudo crontab -l 2>/dev/null | grep -v nexo-gov-backup; echo "0 6 * * * cd $DIR/deploy/servidor && sh backup.sh >> /var/log/nexo-gov-backup.log 2>&1 # nexo-gov-backup" ) | sudo crontab -

echo
echo "Pronto. Confira com: cd $DIR/deploy/servidor && sudo docker compose ps"
