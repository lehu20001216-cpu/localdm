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
import './styles/v3.css'
import { isWebView2DevHost, resolveDevBridgeUrl } from './dev-ws-bridge'
import { ProductionBoot } from './ProductionBoot'
const root=createRoot(document.getElementById('root')!)
const useProductionHost=location.origin==='https://paletale.local'||(import.meta.env.DEV&&(isWebView2DevHost()||resolveDevBridgeUrl()!==null))
if(useProductionHost){
  root.render(<ProductionBoot/>)
  void import('./ProductionApp').then(({ProductionApp})=>root.render(<ProductionApp/>)).catch(()=>root.render(<ProductionBoot error="生产界面加载失败。"/>))
}else{
  root.render(<ProductionBoot error="请从桌面端打开，或在地址里带上调试桥参数。"/>)
}
