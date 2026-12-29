import argparse
import datetime as dt
import hashlib
import json
import re
import unicodedata
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"


def tag(namespace, name):
    return f"{{{namespace}}}{name}"


def normalise_header(value):
    value = unicodedata.normalize("NFKD", value)
    value = "".join(char for char in value if not unicodedata.combining(char))
    return re.sub(r"[^a-z0-9]+", "", value.lower())


def read_cell(cell, shared_strings):
    cell_type = cell.attrib.get("t")
    value = cell.find(tag(MAIN_NS, "v"))
    if cell_type == "inlineStr":
        return "".join(node.text or "" for node in cell.iter(tag(MAIN_NS, "t")))
    if value is None:
        return ""
    if cell_type == "s":
        return shared_strings[int(value.text)]
    return value.text or ""


def number(value, label, row_number):
    if value.strip() in ("", "-", "—"):
        return None
    try:
        result = float(value.replace(",", "."))
    except ValueError as error:
        raise ValueError(f"Linha {row_number}: valor inválido na coluna {label}: {value!r}") from error
    if not 0 <= result < float("inf"):
        raise ValueError(f"Linha {row_number}: valor negativo ou inválido na coluna {label}.")
    return result


def parse_date(value, row_number):
    if value == "":
        raise ValueError(f"Linha {row_number}: a data está vazia.")
    try:
        serial = float(value)
        return (dt.datetime(1899, 12, 30) + dt.timedelta(days=serial)).date().isoformat()
    except ValueError:
        pass
    try:
        return dt.date.fromisoformat(value[:10]).isoformat()
    except ValueError:
        pass
    try:
        return dt.datetime.strptime(value, "%d/%m/%Y").date().isoformat()
    except ValueError as error:
        raise ValueError(f"Linha {row_number}: data inválida: {value!r}") from error


def main():
    parser = argparse.ArgumentParser(
        description="Converte uma planilha XLSM em um arquivo de importação local da Garagem. Não executa macros."
    )
    parser.add_argument("arquivo", type=Path, help="Arquivo XLSM exportado pelo Excel")
    parser.add_argument("--veiculo", default="Minha moto", help="Nome do veículo associado ao histórico")
    parser.add_argument("--saida", type=Path, help="Arquivo JSON de saída (padrão: <arquivo>.import.json)")
    args = parser.parse_args()

    if not args.arquivo.is_file():
        parser.error(f"Arquivo não encontrado: {args.arquivo}")
    output = args.saida or args.arquivo.with_name(f"{args.arquivo.stem}.import.json")

    with zipfile.ZipFile(args.arquivo) as workbook:
        names = set(workbook.namelist())
        workbook_root = ET.fromstring(workbook.read("xl/workbook.xml"))
        relationships_root = ET.fromstring(workbook.read("xl/_rels/workbook.xml.rels"))
        relationships = {
            relationship.attrib["Id"]: relationship.attrib["Target"]
            for relationship in relationships_root.findall(tag(PACKAGE_REL_NS, "Relationship"))
        }
        shared_strings = []
        if "xl/sharedStrings.xml" in names:
            strings_root = ET.fromstring(workbook.read("xl/sharedStrings.xml"))
            shared_strings = [
                "".join(node.text or "" for node in item.iter(tag(MAIN_NS, "t")))
                for item in strings_root.findall(tag(MAIN_NS, "si"))
            ]

        selected_sheet = None
        selected_name = None
        headers = None
        for sheet in workbook_root.findall(f"{tag(MAIN_NS, 'sheets')}/{tag(MAIN_NS, 'sheet')}"):
            relationship_id = sheet.attrib[tag(REL_NS, "id")]
            target = relationships[relationship_id]
            sheet_path = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
            sheet_path = sheet_path.replace("xl/xl/", "xl/")
            sheet_root = ET.fromstring(workbook.read(sheet_path))
            first_row = sheet_root.find(f"{tag(MAIN_NS, 'sheetData')}/{tag(MAIN_NS, 'row')}")
            if first_row is None:
                continue
            cells = {cell.attrib["r"]: read_cell(cell, shared_strings) for cell in first_row.findall(tag(MAIN_NS, "c"))}
            candidate = {normalise_header(value): reference.rstrip("0123456789") for reference, value in cells.items()}
            if {"data", "descricao", "valor"}.issubset(candidate):
                selected_sheet = sheet_root
                selected_name = sheet.attrib["name"]
                headers = candidate
                break

    if selected_sheet is None:
        raise ValueError("Não encontrei uma aba com as colunas Data, Descrição e Valor.")

    records = []
    sheet_data = selected_sheet.find(tag(MAIN_NS, "sheetData"))
    for row in sheet_data.findall(tag(MAIN_NS, "row")):
        row_number = int(row.attrib["r"])
        if row_number == 1:
            continue
        cells = {
            cell.attrib["r"].rstrip("0123456789"): read_cell(cell, shared_strings)
            for cell in row.findall(tag(MAIN_NS, "c"))
        }
        if not any(cells.values()):
            continue

        def field(*names):
            for name in names:
                column = headers.get(normalise_header(name))
                if column:
                    return cells.get(column, "")
            return ""

        description = field("Descrição").strip()
        if not description:
            raise ValueError(f"Linha {row_number}: há dados, mas a descrição está vazia.")

        date = parse_date(field("Data"), row_number)
        amount = number(field("Valor"), "Valor", row_number)
        liters = number(field("Litros"), "Litros", row_number)
        unit_price = number(field("R$/L"), "R$/L", row_number)
        odometer = number(field("KM Odo"), "KM Odo", row_number)
        trip_km = number(field("Km Trip"), "Km Trip", row_number)
        record = {
            "date": date,
            "description": description,
            "amount": amount,
            "liters": liters,
            "unitPrice": unit_price,
            "odometer": odometer,
            "tripKm": trip_km,
            "notes": field("Observações").strip(),
            "sourceRow": row_number,
        }
        canonical = json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        record["id"] = "xlsm-" + hashlib.sha256(f"{row_number}\0{canonical}".encode("utf-8")).hexdigest()[:24]
        records.append(record)

    if not records:
        raise ValueError("A aba selecionada não contém lançamentos.")
    missing_amount = sum(record["amount"] is None for record in records)

    payload = {
        "version": 1,
        "format": "garagem-spreadsheet-import",
        "vehicleName": args.veiculo.strip() or "Minha moto",
        "sourceSheet": selected_name,
        "records": records,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Importação preparada: {len(records)} lançamentos ({selected_name}).")
    if missing_amount:
        print(f"Atenção: {missing_amount} lançamento(s) não têm valor preenchido e serão importados sem valor.")
    print(f"Arquivo: {output}")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, OSError, ET.ParseError, ValueError, zipfile.BadZipFile) as error:
        raise SystemExit(f"Erro ao converter planilha: {error}")
