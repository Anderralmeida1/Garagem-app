# Garagem — controle pessoal de veículos

Aplicação web instalável para registrar veículos, despesas, abastecimentos, manutenção, acessórios e quilometragem. Os dados ficam no armazenamento local do navegador (IndexedDB) e a interface funciona offline depois da primeira visita.

O tema acompanha o sistema do aparelho por padrão. Use o botão **Tema** no cabeçalho para alternar entre **Sistema**, **Claro** e **Escuro**; a preferência fica salva neste navegador.

Na **Visão geral**, use o seletor **Visão de** para alternar entre todos os veículos e um veículo específico, sem sair da página. A seleção fica salva neste navegador.

No cadastro de cada veículo, você pode definir o intervalo de manutenção, a quilometragem-base e escolher entre contar o intervalo a partir da base ou usar os múltiplos fixos do intervalo após ela. A Visão geral avisa 500 km antes do limite, com base no hodômetro dos lançamentos. Registrar uma manutenção dentro da janela do aviso libera o próximo marco.

## Executar no computador

É necessário ter Node.js instalado. Na pasta do projeto, execute:

```powershell
npm start
```

Abra `http://localhost:4173`. O servidor usa apenas módulos nativos do Node.js, sem dependências para instalar.

## Usar no Android

Publique os arquivos em um serviço estático com HTTPS (por exemplo, GitHub Pages ou Cloudflare Pages), abra o endereço no Chrome do Android e use **Instalar app** ou **Adicionar à tela inicial**. Depois da primeira visita, a interface funciona offline; os dados continuam neste aparelho.

## Dados e planilhas

- **Exportar planilha** baixa os lançamentos em CSV, compatível com Excel e Google Sheets.
- **Backup** baixa um arquivo JSON. **Importar** mescla um backup com os dados existentes, sem apagar registros.
- As ações de exportação e backup ficam na aba **Relatórios**. Cada alteração é salva primeiro no aparelho; a nuvem sincroniza quando há conexão e uma sessão ativa.
- O cadastro de abastecimento guarda valor total, litros, preço médio por litro, hodômetro e, opcionalmente, distância desde o último abastecimento. O preço por litro é calculado pelo valor dividido pelos litros.
- No cadastro de veículos, escolha **Carro** ou **Moto** para exibir o ícone correspondente.
- Relatórios mostram gastos por categoria e mês. O consumo em km/L não é estimado automaticamente, pois só deve ser exibido quando as distâncias entre abastecimentos forem confiáveis.
- Sem conectar a nuvem, cada navegador mantém sua própria cópia. Guarde os backups em local seguro.

## Importar o histórico de uma planilha XLSM

O conversor usa apenas a biblioteca padrão do Python e lê as células da planilha; **não executa macros**. No PowerShell, gere um arquivo de importação temporário:

```powershell
python tools\importar-xlsm.py "C:\caminho\Gastos Moto.xlsm" --veiculo "Minha moto" --saida "$env:TEMP\gastos-moto-import.json"
```

No app, abra **Lançamentos → Importar planilha**, selecione o JSON gerado, revise a quantidade de lançamentos e escolha o veículo. As descrições são preservadas e as categorias são sugeridas automaticamente. Valores em branco (incluindo `-`) permanecem sem valor. O identificador por linha evita duplicar os lançamentos ao importar novamente o mesmo arquivo. Depois, você pode editar a categoria e os dados de cada lançamento.

Para a planilha fornecida, o conversor encontrou 190 lançamentos; um deles não tem valor informado e será mantido assim.

## Sincronizar Android e PC com Supabase

A sincronização é opcional e usa uma conta particular. Os registros continuam sendo gravados no aparelho quando a internet cai; ao voltar a conexão, o app envia as alterações e baixa os dados do outro dispositivo.

1. Crie um projeto Supabase e um usuário de acesso. Como o app é particular, desative o cadastro público de novas contas no painel Supabase.
2. No **SQL Editor** do projeto, execute [supabase/schema.sql](./supabase/schema.sql). A tabela aplica RLS e só permite que um usuário autenticado leia ou altere os próprios dados.
3. Publique os arquivos do app em um endereço HTTPS. No Android e no PC, abra o mesmo endereço, use **Entrar na nuvem** e informe o e-mail e a senha do usuário Supabase criado no painel. A URL do projeto e a chave pública **publishable** já estão configuradas no app.
4. O app sincroniza após entrar, quando houver novos registros e quando a conexão voltar. A barra superior mostra o estado. Em caso de edição do mesmo registro nos dois aparelhos enquanto estavam offline, prevalece a alteração com horário mais recente.

Nunca use uma chave `service_role` no app nem publique o arquivo de planilha. A chave publishable é pública e fica no código do app; a proteção dos dados depende da autenticação e das políticas RLS. A senha não é salva pelo app.

O histórico já importado fica no armazenamento local da origem `localhost`. Ao publicar o app em outro endereço, execute novamente o conversor e importe o arquivo JSON nesse endereço antes de sincronizar.

## Campos

- Veículo: nome, tipo (carro ou moto), marca/modelo, ano e placa.
- Lançamento: veículo, categoria, data, quilometragem, valor, litros, preço por litro calculado, descrição e observações.

O uso local não exige conta. A sincronização remota só começa depois que você configura seu projeto Supabase.
