import { Megaphone } from 'lucide-react';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { LOGIN_CUTOFF_LABEL } from '@/config/orgShutdown';

export const ShutdownNoticeSection = () => {
    return (
        <section id='shutdown-notice' className='container pt-4'>
            <Alert className='bg-amber-50 border-amber-300 text-amber-900'>
                <Megaphone className='text-amber-600' />
                <AlertTitle>TrashMob.eco is shutting down</AlertTitle>
                <AlertDescription className='text-amber-900'>
                    <p>
                        The site and apps will be going offline soon. New event creation and new account sign-ups are
                        closed; existing users can still log in through {LOGIN_CUTOFF_LABEL}.
                    </p>
                    <p className='mt-2'>
                        We're deeply grateful for the support every volunteer has given this organization over the last
                        five years — we hope we've helped your community in some way.
                    </p>
                </AlertDescription>
            </Alert>
        </section>
    );
};
