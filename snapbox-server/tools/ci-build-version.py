#!/usr/bin/env python3
"""只给 GitHub Actions 的构建副本标记 Maven 版本，不提交 POM。"""

import os
import re
import sys
from pathlib import Path
from xml.etree import ElementTree as ET

MAVEN = "http://maven.apache.org/POM/4.0.0"


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("用法：python3 ci-build-version.py <pom.xml>")
    number = os.environ.get("GITHUB_RUN_NUMBER", "")
    attempt = os.environ.get("GITHUB_RUN_ATTEMPT", "")
    output = os.environ.get("GITHUB_OUTPUT")
    if not output or not all(re.fullmatch(r"[1-9][0-9]*", value) for value in (number, attempt)):
        raise SystemExit("缺少有效的 GitHub Actions 运行编号、尝试次数或输出文件")

    pom = Path(sys.argv[1])
    tree = ET.parse(pom, parser=ET.XMLParser(target=ET.TreeBuilder(insert_comments=True)))
    element = tree.getroot().find(f"{{{MAVEN}}}version")
    base = (element.text or "").strip() if element is not None else ""
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", base):
        raise SystemExit("pom.xml 的项目版本应为三段数字，例如 1.0.0")

    version = f"{base}-build.{number}.{attempt}"
    element.text = version
    ET.register_namespace("", MAVEN)
    ET.register_namespace("xsi", "http://www.w3.org/2001/XMLSchema-instance")
    tree.write(pom, encoding="utf-8", xml_declaration=True)
    with Path(output).open("a", encoding="utf-8", newline="\n") as log:
        log.write(f"version={version}\n")
    print(f"构建版本：{version}")


if __name__ == "__main__":
    main()
