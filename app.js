// A native import keeps Zeus from emitting CommonJS exports for the ZML entry point.
import '@zos/ui';
import { BaseApp } from '@zeppos/zml/base-app';

App(BaseApp());
