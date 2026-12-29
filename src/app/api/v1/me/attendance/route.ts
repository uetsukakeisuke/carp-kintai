import { employeeRead } from '../../../../../lib/employee-ai-api';
export const dynamic='force-dynamic';
export async function GET(req:Request){return employeeRead(req);}
