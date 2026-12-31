"""Tenta criar a máquina grátis (VM.Standard.A1.Flex) do PREVINA na Oracle
Cloud, em São Paulo, até conseguir ou acabar o tempo (TEMPO_MAX, em segundos).

Roda no GitHub Actions (.github/workflows/criar-servidor-oracle.yml). Lê a
chave de API dos segredos OCI_USUARIO, OCI_TENANCY, OCI_DIGITAL, OCI_CHAVE e a
chave SSH pública de OCI_SSH_PUB. Não imprime nenhum desses valores.
O quadro "Configuration file preview" inteiro pode ir num só desses segredos.

Saída (GITHUB_OUTPUT): pronto=sim quando a máquina existe ou foi criada;
continuar=sim quando o tempo acabou sem vaga (o workflow dispara a próxima rodada).
"""

import os
import sys
import time

import oci

NOME = "previna-app"
FORMA = "VM.Standard.A1.Flex"
SUBREDE = "public subnet-previnavcn"
REGIAO = os.environ.get("OCI_REGIAO", "sa-saopaulo-1")
TAMANHOS = [(2, 12), (1, 6)]
VIVOS = {"PROVISIONING", "STARTING", "RUNNING", "STOPPING", "STOPPED"}


def saida(chave, valor):
    caminho = os.environ.get("GITHUB_OUTPUT")
    if caminho:
        with open(caminho, "a", encoding="utf-8") as f:
            f.write(f"{chave}={valor}\n")


def hora():
    return time.strftime("%H:%M:%S", time.gmtime(time.time() - 3 * 3600))


def ip_publico(computacao, rede, tenancy, instancia_id):
    for anexo in computacao.list_vnic_attachments(
        compartment_id=tenancy, instance_id=instancia_id
    ).data:
        vnic = rede.get_vnic(anexo.vnic_id).data
        if vnic.public_ip:
            return vnic.public_ip
    return None


def aceitar_quadro():
    """Aceita o quadro "Configuration file preview" inteiro colado em qualquer
    um dos segredos OCI_USUARIO, OCI_TENANCY ou OCI_DIGITAL."""
    campos = {}
    for nome in ("OCI_USUARIO", "OCI_TENANCY", "OCI_DIGITAL"):
        for linha in os.environ.get(nome, "").splitlines():
            chave, _, valor = linha.partition("=")
            valor = valor.split("#")[0].strip()
            if valor:
                campos[chave.strip().lower()] = valor
    for nome, campo in (("OCI_USUARIO", "user"), ("OCI_TENANCY", "tenancy"), ("OCI_DIGITAL", "fingerprint")):
        texto = os.environ.get(nome, "").strip()
        if campo in campos and ("=" in texto or not texto):
            os.environ[nome] = campos[campo]


def main():
    aceitar_quadro()
    faltando = [
        n
        for n in ("OCI_USUARIO", "OCI_TENANCY", "OCI_DIGITAL", "OCI_CHAVE", "OCI_SSH_PUB")
        if not os.environ.get(n, "").strip()
    ]
    if faltando:
        print("Segredos ainda não cadastrados no GitHub: " + ", ".join(faltando))
        print("Nada a fazer por enquanto.")
        return 0

    tenancy = os.environ["OCI_TENANCY"].strip()
    config = {
        "user": os.environ["OCI_USUARIO"].strip(),
        "tenancy": tenancy,
        "fingerprint": os.environ["OCI_DIGITAL"].strip(),
        "key_content": os.environ["OCI_CHAVE"].strip() + "\n",
        "region": REGIAO,
    }
    oci.config.validate_config(config)
    sem_repeticao = oci.retry.NoneRetryStrategy()
    identidade = oci.identity.IdentityClient(config)
    computacao = oci.core.ComputeClient(config, retry_strategy=sem_repeticao)
    rede = oci.core.VirtualNetworkClient(config)

    existentes = [
        i
        for i in computacao.list_instances(compartment_id=tenancy, display_name=NOME).data
        if i.lifecycle_state in VIVOS
    ]
    if existentes:
        ip = ip_publico(computacao, rede, tenancy, existentes[0].id)
        print(f"A máquina {NOME} já existe ({existentes[0].lifecycle_state}). IP público: {ip}")
        saida("pronto", "sim")
        return 0

    zonas = [z.name for z in identidade.list_availability_domains(tenancy).data]
    subredes = rede.list_subnets(compartment_id=tenancy, display_name=SUBREDE).data
    if not subredes:
        print(f"Sub-rede '{SUBREDE}' não encontrada.")
        return 1
    imagens = computacao.list_images(
        compartment_id=tenancy,
        operating_system="Canonical Ubuntu",
        operating_system_version="24.04",
        shape=FORMA,
        sort_by="TIMECREATED",
        sort_order="DESC",
    ).data
    if not imagens:
        print("Imagem Ubuntu 24.04 para A1 não encontrada.")
        return 1
    print(f"Zonas: {len(zonas)}. Imagem: {imagens[0].display_name}")

    limite = time.time() + int(os.environ.get("TEMPO_MAX", "780"))
    tentativa = 0
    while time.time() < limite:
        tentativa += 1
        espera = 60
        for zona in zonas:
            for ocpus, memoria in TAMANHOS:
                detalhes = oci.core.models.LaunchInstanceDetails(
                    availability_domain=zona,
                    compartment_id=tenancy,
                    display_name=NOME,
                    shape=FORMA,
                    shape_config=oci.core.models.LaunchInstanceShapeConfigDetails(
                        ocpus=ocpus, memory_in_gbs=memoria
                    ),
                    source_details=oci.core.models.InstanceSourceViaImageDetails(
                        image_id=imagens[0].id, boot_volume_size_in_gbs=100
                    ),
                    create_vnic_details=oci.core.models.CreateVnicDetails(
                        subnet_id=subredes[0].id, assign_public_ip=True
                    ),
                    metadata={"ssh_authorized_keys": os.environ["OCI_SSH_PUB"].strip()},
                    is_pv_encryption_in_transit_enabled=True,
                )
                try:
                    inst = computacao.launch_instance(detalhes).data
                except oci.exceptions.ServiceError as erro:
                    texto = f"{erro.code} {erro.message}".lower()
                    if erro.status == 429 or "capacity" in texto:
                        print(f"{hora()} tentativa {tentativa} ({ocpus}/{memoria} GB): sem vaga ({erro.status})")
                        if erro.status == 429:
                            espera = 120
                        time.sleep(20)
                        continue
                    print(f"Erro diferente da Oracle: {erro.status} {erro.code}: {erro.message}")
                    return 1
                print(f"CRIADA na tentativa {tentativa} com {ocpus} OCPU / {memoria} GB.")
                inst = oci.wait_until(
                    computacao,
                    computacao.get_instance(inst.id),
                    "lifecycle_state",
                    "RUNNING",
                    max_wait_seconds=900,
                ).data
                ip = ip_publico(computacao, rede, tenancy, inst.id)
                print(f"Máquina {NOME} ligada. IP público: {ip}")
                saida("pronto", "sim")
                return 0
        time.sleep(espera)
    print("Tempo desta rodada acabou sem vaga; a próxima rodada tenta de novo.")
    saida("continuar", "sim")
    return 0


if __name__ == "__main__":
    sys.exit(main())
