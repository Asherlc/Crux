sources := CruxCore/Sources
vendor := $(sources)/CQuickJS/vendor
core := $(sources)/CruxCore
version := 0.18.0
sha256 := 28bcd89aa3683fd2a946537e5ce3f11cc46b5cbf3383c7561aaef3df5ff9f1dd

.PHONY: prepare test
prepare: $(core)/QuickJS-LICENSE.txt
	../node_modules/.bin/esbuild ../.tools/apple-catalogue.js --bundle --platform=browser --target=es2020 --minify --format=iife --global-name=Catalogue --outfile=catalogue.js
	../node_modules/.bin/esbuild core.js --bundle --platform=neutral --main-fields=main --format=iife --global-name=CruxBridge --outfile=$(core)/core.js
	../node_modules/.bin/esbuild transfer.js --bundle --platform=neutral --main-fields=main --format=iife --global-name=CruxTransfer --outfile=$(core)/transfer.js

# Compile just the engine. The optional OS module uses APIs unavailable on watchOS.
$(core)/QuickJS-LICENSE.txt: Makefile
	mkdir -p $(vendor)
	curl -fsSL https://github.com/quickjs-ng/quickjs/archive/refs/tags/v$(version).tar.gz -o $(vendor)/source.tar.gz
	echo "$(sha256)  $(vendor)/source.tar.gz" | shasum -a 256 -c -
	tar -xzf $(vendor)/source.tar.gz -C $(vendor) --strip-components=1 $(addprefix quickjs-$(version)/,quickjs.c dtoa.c libregexp.c libunicode.c '*.h' LICENSE)
	rm $(vendor)/source.tar.gz
	cp $(vendor)/LICENSE $@

test: prepare
	swift test --package-path CruxCore
