import { useCallback, useEffect, useState } from 'react';
import { ManageEventDashboardLayout } from './_layout';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Form, FormControl, FormDescription, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { EnhancedFormLabel as FormLabel } from '@/components/ui/custom/form';
import { CharacterCounter } from '@/components/ui/character-counter';
import { useQuery } from '@tanstack/react-query';
import { GetMyTeams } from '@/services/teams';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/datepicker';
import { Textarea } from '@/components/ui/textarea';
import { TimePicker } from '@/components/ui/timepicker';
import { GoogleMap } from '@/components/Map/GoogleMap';
import { APIProvider, MapMouseEvent, Marker, useMap } from '@vis.gl/react-google-maps';
import { AzureSearchLocationInput, SearchLocationOption } from '@/components/Map/AzureSearchLocationInput';
import { useGetGoogleMapApiKey } from '@/hooks/useGetGoogleMapApiKey';
import { Select, SelectItem, SelectContent, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useGetEventTypes } from '@/hooks/useGetEventTypes';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { EventStatusActive } from '@/components/Models/Constants';
import { EventPlaceAndLocation } from '@/components/events/event-list';
import moment from 'moment';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CreateEvent, GetUserEvents } from '@/services/events';
import EventData from '@/components/Models/EventData';
import LitterReportData from '@/components/Models/LitterReportData';
import { AddEventLitterReport, GetEventLitterReports } from '@/services/event-litter-reports';
import { ReverseGeocode, ReverseGeocode_Params } from '@/services/maps';
import { useLogin } from '@/hooks/useLogin';
import { useToast } from '@/hooks/use-toast';
import { useFeatureMetrics } from '@/hooks/useFeatureMetrics';
import { trackEventCreatedConversion } from '@/lib/analytics';
import { Link, useLocation, useNavigate } from 'react-router';
import { HeroSection } from '@/components/Customization/HeroSection';
import { EVENT_CREATION_CLOSED } from '@/config/orgShutdown';
import { Badge } from '@/components/ui/badge';
import { Loader2 } from 'lucide-react';
import { GetRequiredWaivers } from '@/services/user-waivers';
import { WaiverSigningFlow } from '@/components/Waivers';

const createMomentFromDateAndTime = (eventDate: Date, eventTimeStart: string) => {
    const eventDateMoment = moment(eventDate);
    const start = moment(`${eventDateMoment.format('YYYY-MM-DD')} ${eventTimeStart}`);
    return start;
};

const MAX_EVENT_NAME_LENGTH = 256;
const MAX_EVENT_DESC_LENGTH = 2048;

const createEventSchema = z.object({
    name: z
        .string()
        .min(2, { message: 'Event name must be at least 2 characters.' })
        .max(MAX_EVENT_NAME_LENGTH, {
            message: `Event name must be shorter than ${MAX_EVENT_NAME_LENGTH} characters.`,
        }),
    description: z.string().max(MAX_EVENT_DESC_LENGTH, {
        message: `Event description must be shorter than ${MAX_EVENT_DESC_LENGTH} characters.`,
    }),
    eventDate: z.date(),
    eventTimeStart: z.string(),
    eventTimeEnd: z.string(),
    eventTypeId: z.string(),
    streetAddress: z.string().optional(),
    city: z.string().optional(),
    region: z.string().optional(),
    country: z.string().optional(),
    postalCode: z.string().optional(),
    // z.coerce.number() (not z.number()) because <Input type='number'> always emits
    // strings via onChange. With plain z.number(), Zod fails validation as "Invalid input"
    // on any user-typed value even though the visible field looks correct.
    latitude: z.coerce.number(),
    longitude: z.coerce.number(),
    maxNumberOfParticipants: z.coerce.number().min(0),
    eventVisibilityId: z.string(),
    teamId: z.string().nullable().optional(),
    createdByUserId: z.string(),
    eventStatusId: z.number(),
    locationConfirmed: z.boolean(),
});

export const CreateEventPage = () => {
    const { currentUser } = useLogin();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const location = useLocation();
    const { trackEventAction } = useFeatureMetrics();

    // Check if we're creating an event from a litter report
    const { fromLitterReport } = (location.state || {}) as { fromLitterReport?: LitterReportData };

    const { data: eventTypes } = useGetEventTypes();
    const { data: myTeams } = useQuery({ queryKey: GetMyTeams().key, queryFn: GetMyTeams().service });
    const steps = [
        { key: 'pick-location', label: 'Pick Location' },
        { key: 'edit-detail', label: 'Edit Detail' },
        { key: 'review', label: 'Review' },
    ];
    const [step, setStep] = useState<string>(fromLitterReport ? 'edit-detail' : 'pick-location');

    // Fetch required waivers for the current user
    const { data: requiredWaivers, refetch: refetchWaivers } = useQuery({
        queryKey: GetRequiredWaivers().key,
        queryFn: GetRequiredWaivers().service,
        select: (res) => res.data,
        enabled: !!currentUser.id,
    });

    // Show waiver flow immediately on page load if there are unsigned waivers
    const hasPendingWaivers = requiredWaivers && requiredWaivers.length > 0;
    const [showWaiverFlow, setShowWaiverFlow] = useState(false);

    useEffect(() => {
        if (hasPendingWaivers) {
            setShowWaiverFlow(true);
        }
    }, [hasPendingWaivers]);

    const addEventLitterReport = useMutation({
        mutationKey: AddEventLitterReport().key,
        mutationFn: AddEventLitterReport().service,
    });

    const createEvent = useMutation({
        mutationKey: CreateEvent().key,
        mutationFn: CreateEvent().service,
        onSuccess: async (response, variable) => {
            // Track event creation
            if (response.data?.id) {
                trackEventAction('Create', response.data.id, {
                    eventTypeId: variable.eventTypeId,
                    fromLitterReport: !!fromLitterReport,
                });
                trackEventCreatedConversion(currentUser.email ? { email: currentUser.email } : undefined);
            }

            // If this event was created from a litter report, associate them
            if (fromLitterReport && response.data?.id) {
                try {
                    await addEventLitterReport.mutateAsync({
                        eventId: response.data.id,
                        litterReportId: fromLitterReport.id,
                    });
                    await queryClient.invalidateQueries({
                        queryKey: GetEventLitterReports({ eventId: response.data.id }).key,
                    });
                } catch {
                    // Don't fail event creation if association fails
                    console.error('Failed to associate litter report with event');
                }
            }

            toast({
                duration: 10000,
                variant: 'primary',
                title: `Event ${variable.name} created!`,
                description: `${moment(variable.eventDate).format('dddd, MMMM Do YYYY [at] h:mm a')}`,
            });
            queryClient.invalidateQueries({
                queryKey: GetUserEvents({ userId: currentUser.id }).key,
                refetchType: 'all',
            });
            navigate('/mydashboard', {
                state: {
                    newEventCreated: true,
                },
            });
        },
    });

    const form = useForm<z.infer<typeof createEventSchema>>({
        resolver: zodResolver(createEventSchema),
        defaultValues: {
            eventTypeId: '1',
            eventDate: moment().add(1, 'day').toDate(),
            eventTimeStart: '9:00',
            eventTimeEnd: '11:00',
            eventVisibilityId: '1',
            teamId: null,
            maxNumberOfParticipants: 10,
            locationConfirmed: false,
            createdByUserId: currentUser.id,
            eventStatusId: EventStatusActive,
        },
    });

    const [previewValues, setPreviewValues] = useState<z.infer<typeof createEventSchema> | null>(null);

    // Pre-populate form when creating from a litter report
    useEffect(() => {
        if (fromLitterReport) {
            const firstImage = fromLitterReport.images?.[0];
            if (firstImage) {
                form.setValue('latitude', firstImage.latitude || 0);
                form.setValue('longitude', firstImage.longitude || 0);
                form.setValue('streetAddress', firstImage.streetAddress || '');
                form.setValue('city', firstImage.city || '');
                form.setValue('region', firstImage.region || '');
                form.setValue('country', firstImage.country || '');
                form.setValue('postalCode', firstImage.postalCode || '');
                form.setValue('locationConfirmed', true);
            }
            form.setValue('name', `Clean up: ${fromLitterReport.name || 'Reported Litter'}`);
            if (fromLitterReport.description) {
                form.setValue('description', fromLitterReport.description);
            }
        }
    }, [fromLitterReport, form]);

    const saveDetail = async () => {
        // Validate location & detail
        const validated = await form.trigger([
            'name',
            'description',
            'eventDate',
            'eventTimeStart',
            'eventTimeEnd',
            'maxNumberOfParticipants',
            'eventVisibilityId',
            'latitude',
            'longitude',
        ]);
        if (validated) {
            // Snapshot current value for preview
            const currentValues = form.getValues();
            setPreviewValues(currentValues);
            setStep('review');
        }
    };

    function buildEventBody(formValues: z.infer<typeof createEventSchema>) {
        const body = new EventData();

        const start = createMomentFromDateAndTime(formValues.eventDate, formValues.eventTimeStart);
        const end = createMomentFromDateAndTime(formValues.eventDate, formValues.eventTimeEnd);
        const diffMinutes = end.diff(start, 'minutes');
        const durationHours = Math.floor(diffMinutes / 60);
        const durationMinutes = diffMinutes % 60;
        body.name = formValues.name ?? '';
        body.description = formValues.description ?? '';
        body.eventDate = start.toDate();
        body.durationHours = durationHours ?? 2;
        body.durationMinutes = durationMinutes ?? 0;
        body.eventTypeId = Number(formValues.eventTypeId);
        body.streetAddress = formValues.streetAddress ?? '';
        body.city = formValues.city ?? '';
        body.region = formValues.region ?? '';
        body.country = formValues.country ?? '';
        body.postalCode = formValues.postalCode ?? '';
        body.latitude = formValues.latitude ?? 0;
        body.longitude = formValues.longitude ?? 0;
        body.maxNumberOfParticipants = formValues.maxNumberOfParticipants ?? 0;
        body.eventVisibilityId = Number(formValues.eventVisibilityId);
        body.teamId = formValues.eventVisibilityId === '2' ? (formValues.teamId ?? null) : null;
        body.createdByUserId = currentUser.id;
        body.eventStatusId = formValues.eventStatusId;
        return body;
    }

    function onSubmit(formValues: z.infer<typeof createEventSchema>) {
        createEvent.mutate(buildEventBody(formValues));
    }

    const handleWaiverFlowComplete = useCallback(
        (allSigned: boolean) => {
            setShowWaiverFlow(false);
            if (allSigned) {
                refetchWaivers();
            } else {
                // User dismissed waivers without signing — navigate to home since waivers are required
                navigate('/');
            }
        },
        [refetchWaivers, navigate],
    );

    const map = useMap('locationPicker');

    const handleSelectSearchLocation = useCallback(
        (location: SearchLocationOption) => {
            const { lat, lon } = location.position;
            form.setValue('latitude', lat);
            form.setValue('longitude', lon);

            // side effect: Move Map Center
            if (map) map.panTo({ lat, lng: lon });
        },
        [map],
    );

    const handleClickMap = useCallback((e: MapMouseEvent) => {
        if (e.detail.latLng) {
            const lat = e.detail.latLng.lat;
            const lng = e.detail.latLng.lng;
            form.setValue('latitude', lat);
            form.setValue('longitude', lng);
        }
    }, []);

    const handleMarkerDragEnd = useCallback(async (e: google.maps.MapMouseEvent) => {
        if (e.latLng) {
            const lat = e.latLng.lat();
            const lng = e.latLng.lng();
            form.setValue('latitude', lat);
            form.setValue('longitude', lng);
        }
    }, []);

    const eventName = form.watch('name');
    const eventDescription = form.watch('description');
    const eventVisibilityId = form.watch('eventVisibilityId');
    const latitude = form.watch('latitude');
    const longitude = form.watch('longitude');

    const searchAddressReverse = async (params: ReverseGeocode_Params) => {
        const { data } = await ReverseGeocode().service(params);
        const firstResult = data?.addresses[0];
        if (firstResult) {
            form.setValue('streetAddress', firstResult.address.streetNameAndNumber);
            form.setValue('city', firstResult.address.municipality);
            form.setValue('region', firstResult.address.countrySubdivisionName);
            form.setValue('country', firstResult.address.country);
            form.setValue('postalCode', firstResult.address.postalCode);

            // Set Event default name
            form.setValue('name', `Clean up ${firstResult.address.streetName}, ${firstResult.address.municipality}`);
        }
    };

    useEffect(() => {
        if (latitude && longitude) {
            const params: ReverseGeocode_Params = {
                lat: latitude,
                long: longitude,
            };
            searchAddressReverse(params);
        }
    }, [latitude, longitude]);

    return (
        <ManageEventDashboardLayout title='Create an event'>
            <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className='space-y-2'>
                    <Tabs value={step}>
                        <TabsList className='mb-4 mt-4 bg-transparent gap-x-8 w-full'>
                            {steps.map((step, i) => (
                                <TabsTrigger
                                    key={step.key}
                                    value={step.key}
                                    className={cn(
                                        'grow border-t-2 border-muted bg-transparent rounded-none shadow-none flex flex-col items-start pl-0! pt-4!',
                                        'data-[state=active]:border-primary! data-[state=active]:bg-transparent data-[state=active]:shadow-none',
                                    )}
                                >
                                    <div className='text-primary'>Step {i + 1}</div>
                                    <div className='text-muted-foreground text-sm'>{step.label}</div>
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        <TabsContent value='pick-location'>
                            <div className='grid gap-4 grid-cols-12'>
                                <FormItem className='col-span-12'>
                                    <FormControl>
                                        <AzureSearchLocationInput
                                            className='w-full'
                                            placeholder='Search for address'
                                            onSelectLocation={handleSelectSearchLocation}
                                        />
                                    </FormControl>
                                </FormItem>
                                <FormItem className='col-span-12'>
                                    <GoogleMap
                                        id='locationPicker'
                                        defaultCenter={
                                            latitude && longitude ? { lat: latitude, lng: longitude } : undefined
                                        }
                                        defaultZoom={latitude && longitude ? 16 : undefined}
                                        style={{ width: '100%', height: '300px' }}
                                        onClick={handleClickMap}
                                    >
                                        {latitude && longitude ? (
                                            <Marker
                                                position={{ lat: latitude, lng: longitude }}
                                                draggable
                                                onDragEnd={handleMarkerDragEnd}
                                            />
                                        ) : null}
                                    </GoogleMap>
                                    <FormDescription>
                                        {latitude && longitude
                                            ? 'Drag the marker or click elsewhere on the map to fine-tune the location.'
                                            : 'Search for an address above, or click on the map to set the location.'}
                                    </FormDescription>
                                </FormItem>
                                <div className='col-span-12 flex gap-2 justify-end'>
                                    <Button
                                        type='button'
                                        disabled={!latitude || !longitude}
                                        onClick={() => setStep('edit-detail')}
                                    >
                                        Next
                                    </Button>
                                </div>
                            </div>
                        </TabsContent>
                        <TabsContent value='edit-detail'>
                            <div className='grid gap-4 grid-cols-12'>
                                <FormField
                                    control={form.control}
                                    name='name'
                                    render={({ field }) => (
                                        <FormItem className='col-span-12'>
                                            <FormLabel required>Event Name</FormLabel>
                                            <FormControl>
                                                <Input
                                                    placeholder='New Event'
                                                    maxLength={MAX_EVENT_NAME_LENGTH}
                                                    {...field}
                                                />
                                            </FormControl>
                                            <CharacterCounter
                                                currentLength={eventName?.length || 0}
                                                maxLength={MAX_EVENT_NAME_LENGTH}
                                            />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name='eventTypeId'
                                    render={({ field }) => (
                                        <FormItem className='col-span-6'>
                                            <FormLabel required>Event Type</FormLabel>
                                            <FormControl>
                                                <Select value={field.value} onValueChange={field.onChange}>
                                                    <SelectTrigger className='w-full'>
                                                        <SelectValue placeholder='Clean up Type' />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        {(eventTypes || []).map((type) => (
                                                            <SelectItem key={type.id} value={`${type.id}`}>
                                                                {type.name}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name='eventVisibilityId'
                                    render={({ field }) => (
                                        <FormItem className='col-span-3'>
                                            <FormLabel>Visibility</FormLabel>
                                            <FormControl>
                                                <Select value={field.value} onValueChange={field.onChange}>
                                                    <SelectTrigger className='w-full'>
                                                        <SelectValue placeholder='Visibility' />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value='1'>Public</SelectItem>
                                                        <SelectItem value='2'>Team Only</SelectItem>
                                                        <SelectItem value='3'>Private</SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                {eventVisibilityId === '2' && (
                                    <FormField
                                        control={form.control}
                                        name='teamId'
                                        render={({ field }) => (
                                            <FormItem className='col-span-3'>
                                                <FormLabel>Team</FormLabel>
                                                <FormControl>
                                                    <Select value={field.value ?? ''} onValueChange={field.onChange}>
                                                        <SelectTrigger className='w-full'>
                                                            <SelectValue placeholder='Select team' />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {(myTeams?.data || []).map((team) => (
                                                                <SelectItem key={team.id} value={team.id}>
                                                                    {team.name}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                )}
                                <FormField
                                    control={form.control}
                                    name='maxNumberOfParticipants'
                                    render={({ field }) => (
                                        <FormItem className='col-span-3'>
                                            <FormLabel required>Max attendees</FormLabel>
                                            <FormControl>
                                                <Input
                                                    type='number'
                                                    {...field}
                                                    onChange={(e) => field.onChange(e.target.valueAsNumber)}
                                                />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name='eventDate'
                                    render={({ field }) => (
                                        <FormItem className='col-span-6'>
                                            <FormLabel required>Date</FormLabel>
                                            <FormControl>
                                                <DatePicker {...field} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name='eventTimeStart'
                                    render={({ field }) => (
                                        <FormItem className='col-span-3'>
                                            <FormLabel required>Start time</FormLabel>
                                            <FormControl>
                                                <TimePicker {...field} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name='eventTimeEnd'
                                    render={({ field }) => (
                                        <FormItem className='col-span-3'>
                                            <FormLabel required>End time</FormLabel>
                                            <FormControl>
                                                <TimePicker {...field} />
                                            </FormControl>
                                            <FormMessage />
                                        </FormItem>
                                    )}
                                />
                                <FormField
                                    control={form.control}
                                    name='description'
                                    render={({ field }) => (
                                        <FormItem className='col-span-12'>
                                            <FormLabel>Description</FormLabel>
                                            <FormControl>
                                                <Textarea
                                                    placeholder='Describe the event, what to bring, meeting point, etc.'
                                                    className='resize-none'
                                                    maxLength={MAX_EVENT_DESC_LENGTH}
                                                    {...field}
                                                />
                                            </FormControl>
                                            <CharacterCounter
                                                currentLength={(eventDescription || '').length}
                                                maxLength={MAX_EVENT_DESC_LENGTH}
                                            />
                                        </FormItem>
                                    )}
                                />
                                <div className='col-span-12 flex gap-2 justify-end'>
                                    <Button type='button' variant='outline' onClick={() => setStep('pick-location')}>
                                        Back
                                    </Button>
                                    <Button type='button' onClick={saveDetail}>
                                        Next
                                    </Button>
                                </div>
                            </div>
                        </TabsContent>
                        <TabsContent value='review'>
                            {previewValues ? (
                                <>
                                    <h4 className='text-lg mb-4'>{previewValues.name}</h4>
                                    <p className='mb-4'>
                                        <Badge>
                                            {
                                                eventTypes?.find((type) => `${type.id}` === previewValues.eventTypeId)
                                                    ?.name
                                            }
                                        </Badge>
                                    </p>
                                    <p className='mb-4'>{previewValues.description}</p>
                                    <p className='mb-4'>
                                        <EventPlaceAndLocation
                                            eventDate={createMomentFromDateAndTime(
                                                previewValues.eventDate,
                                                previewValues.eventTimeStart,
                                            ).toDate()}
                                            streetAddress={previewValues.streetAddress}
                                            city={previewValues.city}
                                            region={previewValues.region}
                                        />
                                    </p>
                                    <GoogleMap
                                        defaultCenter={{ lat: latitude, lng: longitude }}
                                        defaultZoom={16}
                                        style={{ width: '100%', height: '300px' }}
                                    >
                                        <Marker position={{ lat: latitude, lng: longitude }} />
                                    </GoogleMap>
                                </>
                            ) : null}
                            <div className='col-span-12 flex gap-2 justify-end my-4'>
                                <Button type='button' variant='outline' onClick={() => setStep('edit-detail')}>
                                    Back
                                </Button>
                                <Button type='submit' disabled={createEvent.isLoading}>
                                    {createEvent.isLoading ? <Loader2 className='animate-spin' /> : null} Create Event
                                </Button>
                            </div>
                        </TabsContent>
                    </Tabs>
                </form>
            </Form>

            {requiredWaivers ? (
                <WaiverSigningFlow
                    waivers={requiredWaivers}
                    open={showWaiverFlow}
                    onComplete={handleWaiverFlowComplete}
                />
            ) : null}
        </ManageEventDashboardLayout>
    );
};

export const CreateEventWrapper = () => {
    const { data: googleApiKey, isLoading } = useGetGoogleMapApiKey();

    if (EVENT_CREATION_CLOSED) {
        return (
            <div>
                <HeroSection
                    Title='Event creation is closed'
                    Description='TrashMob.eco is shutting down and is no longer accepting new events.'
                />
                <div className='container py-8 text-center'>
                    <Link to='/' className='text-primary underline'>
                        Back to the home page
                    </Link>
                </div>
            </div>
        );
    }

    if (isLoading) return null;

    return (
        <APIProvider apiKey={googleApiKey || ''}>
            <CreateEventPage />
        </APIProvider>
    );
};
