import { createRoot } from 'react-dom/client'
import './styles.css'
import './styles/design.generated.css'
import './styles/ported/p5.css'
import './styles/p5.css'
import './p4.css'
import './styles/p2.css'
import './styles/p3.css'
import './styles/ported/host.css'
import './styles/ported/stage.css'
import './styles/global-widescreen.css'
import { isWebView2DevHost, resolveDevBridgeUrl } from './dev-ws-bridge'
const root=createRoot(document.getElementById('root')!)
const useProductionHost=location.origin==='https://paletale.local'||(import.meta.env.DEV&&(isWebView2DevHost()||resolveDevBridgeUrl()!==null))
if(useProductionHost){
  void import('./ProductionApp').then(({ProductionApp})=>root.render(<ProductionApp/>)).catch(()=>root.render(<p role="alert">生产界面加载失败。</p>))
}else{
  void import('./App').then(({App})=>root.render(<App/>))
}
