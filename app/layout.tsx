import type {Metadata} from 'next';
import './globals.css';
export const metadata:Metadata={title:'Прачечная · СПбПУ 14',description:'Запись на стирку в Общежитии СПбПУ 14 на сегодня и завтра.',icons:{icon:'/favicon.svg'}};
// The client loads Telegram asynchronously and waits before any API request.
export default function Layout({children}:{children:React.ReactNode}){return <html lang="ru"><body>{children}</body></html>;}
