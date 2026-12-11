import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({ publicDir: false, plugins: [{
  name: 'early-preferences',
  generateBundle() {
    this.emitFile({type:'asset',fileName:'assets/preferences-bootstrap.js',source:readFileSync(new URL('./src/preferences-bootstrap.js',import.meta.url),'utf8')});
  },
  transformIndexHtml: {order:'post',handler(html) {
    return html.replace('<head>', '<head>\n<script src="/assets/preferences-bootstrap.js"></script>');
  }},
}] });
