import {database,runtime} from '@/lib/server';
import {laundryGET,laundryPOST} from '@/lib/laundry-api';
export const dynamic='force-dynamic';
export const GET=(req:Request)=>laundryGET(req,database(),runtime());
export const POST=(req:Request)=>laundryPOST(req,database(),runtime());
