"""Reemplaza el nombre de la máquina en un CSV de typeperf por "host" antes de publicarlo.

typeperf antepone el nombre de la máquina a cada contador (\\NOMBRE\\Processor(_Total)\\...).

uso: python limpiar_host.py entrada.csv salida.csv
"""
import re
import sys

BARRA = chr(92)
PATRON = re.compile(re.escape(BARRA * 2) + "[^" + re.escape(BARRA) + "]+" + re.escape(BARRA))
REEMPLAZO = BARRA * 2 + "host" + BARRA


def main():
    texto = open(sys.argv[1], encoding="utf-8", errors="replace").read()
    limpio = PATRON.sub(lambda _: REEMPLAZO, texto)
    with open(sys.argv[2], "w", encoding="utf-8") as salida:
        salida.write(limpio)


if __name__ == "__main__":
    main()
