namespace TrashMob.Controllers.V2
{
    using System;
    using System.Collections.Generic;
    using System.Linq;
    using System.Threading;
    using System.Threading.Tasks;
    using Asp.Versioning;
    using Microsoft.AspNetCore.Authorization;
    using Microsoft.AspNetCore.Cors;
    using Microsoft.AspNetCore.Http;
    using Microsoft.AspNetCore.Mvc;
    using Microsoft.EntityFrameworkCore;
    using Microsoft.Extensions.Logging;
    using Microsoft.Identity.Web.Resource;
    using TrashMob.Models;
    using TrashMob.Models.Extensions.V2;
    using TrashMob.Models.Poco;
    using TrashMob.Models.Poco.V2;
    using TrashMob.Security;
    using TrashMob.Shared;
    using TrashMob.Shared.Extensions;
    using TrashMob.Shared.Managers.Interfaces;
    using TrashMob.Shared.Poco;

    /// <summary>
    /// V2 controller for events with server-side pagination and filtering.
    /// </summary>
    [ApiController]
    [ApiVersion("2.0")]
    [EnableCors("_myAllowSpecificOrigins")]
    [Route("api/v{version:apiVersion}/events")]
    public class EventsV2Controller(
        IEventManager eventManager,
        IEventAttendeeManager eventAttendeeManager,
        IEventSummaryManager eventSummaryManager,
        IKeyedManager<User> userManager,
        IAuthorizationService authorizationService,
        ILogger<EventsV2Controller> logger,
        bool allowNewEventCreation = false) : ControllerBase
    {
        private Guid UserId => Guid.TryParse(HttpContext.Items["UserId"]?.ToString(), out var parsedUserId) ? parsedUserId : Guid.Empty;

        /// <summary>
        /// Gets a paginated list of events with optional filtering.
        /// </summary>
        /// <param name="filter">Query parameters for pagination and filtering.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <returns>A paginated list of events.</returns>
        /// <response code="200">Returns the paginated event list.</response>
        [HttpGet]
        [ProducesResponseType(typeof(PagedResponse<EventDto>), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status500InternalServerError)]
        public async Task<IActionResult> GetEvents(
            [FromQuery] EventQueryParameters filter,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetEvents requested with Page={Page}, PageSize={PageSize}",
                filter.Page, filter.PageSize);

            Guid? userId = User.Identity?.IsAuthenticated == true ? UserId : (Guid?)null;

            var query = await eventManager.GetFilteredEventsQueryableAsync(filter, userId, cancellationToken);
            var result = await query.ToPagedAsync(filter, e => e.ToV2Dto(), cancellationToken);

            return Ok(result);
        }

        /// <summary>
        /// Gets a single event by its identifier.
        /// </summary>
        /// <param name="id">The event identifier.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <returns>The event details.</returns>
        /// <response code="200">Returns the event.</response>
        /// <response code="404">Event not found.</response>
        [HttpGet("{id}")]
        [ProducesResponseType(typeof(EventDto), StatusCodes.Status200OK)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status404NotFound)]
        [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status500InternalServerError)]
        public async Task<IActionResult> GetEvent(Guid id, CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetEvent requested for {EventId}", id);

            var mobEvent = await eventManager.GetAsync(id, cancellationToken);

            if (mobEvent is null)
            {
                return NotFound();
            }

            return Ok(mobEvent.ToV2Dto());
        }

        /// <summary>
        /// Gets events for a specific user (created + attending).
        /// </summary>
        /// <param name="userId">The user ID.</param>
        /// <param name="futureEventsOnly">When true, only return future events.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the user's events.</response>
        [HttpGet("userevents/{userId}/{futureEventsOnly}")]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobReadScope)]
        [ProducesResponseType(typeof(IEnumerable<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetUserEvents(Guid userId, bool futureEventsOnly,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetUserEvents User={UserId}, FutureOnly={FutureOnly}", userId, futureEventsOnly);

            var result1 = await eventManager.GetUserEventsAsync(userId, futureEventsOnly, cancellationToken);
            var result2 = await eventAttendeeManager
                .GetEventsUserIsAttendingAsync(userId, futureEventsOnly, cancellationToken);

            var allResults = result1.Union(result2, new EventComparer()).Select(e => e.ToV2Dto());
            return Ok(allResults);
        }

        /// <summary>
        /// Gets events a specific user is attending.
        /// </summary>
        /// <param name="userId">The user ID.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns events the user is attending.</response>
        [HttpGet("eventsuserisattending/{userId}")]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobReadScope)]
        [ProducesResponseType(typeof(IEnumerable<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetEventsUserIsAttending(Guid userId, CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetEventsUserIsAttending User={UserId}", userId);

            var result = await eventAttendeeManager
                .GetEventsUserIsAttendingAsync(userId, cancellationToken: cancellationToken);
            return Ok(result.Select(e => e.ToV2Dto()));
        }

        /// <summary>
        /// Gets event locations within a specific time range.
        /// </summary>
        /// <param name="startTime">The start time (ISO 8601).</param>
        /// <param name="endTime">The end time (ISO 8601).</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns event locations in the time range.</response>
        [HttpGet("locationsbytimerange")]
        [ProducesResponseType(typeof(IEnumerable<Location>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetEventLocationsByTimeRange(
            [FromQuery] DateTimeOffset? startTime,
            [FromQuery] DateTimeOffset? endTime,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetEventLocationsByTimeRange Start={Start}, End={End}", startTime, endTime);

            var result = await eventManager.GetEventLocationsByTimeRangeAsync(startTime, endTime, cancellationToken);
            return Ok(result);
        }

        /// <summary>
        /// Gets a paginated list of filtered events.
        /// </summary>
        /// <param name="filter">The event filter.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns a paginated list of filtered events.</response>
        [HttpPost("pagedfilteredevents")]
        [ProducesResponseType(typeof(PaginatedResponseDto<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetPagedFilteredEvents(
            [FromBody] EventFilter filter,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetPagedFilteredEvents");

            Guid? userId = User.Identity?.IsAuthenticated == true ? UserId : (Guid?)null;
            var result = await eventManager.GetFilteredEventsAsync(filter, userId, cancellationToken);

            var ordered = result.OrderByDescending(e => e.EventDate).ToList();

            var pageIndex = filter.PageIndex.GetValueOrDefault(1);
            var pageSize = filter.PageSize.GetValueOrDefault(ordered.Count);
            var items = ordered.Skip((pageIndex - 1) * pageSize).Take(pageSize).Select(e => e.ToV2Dto()).ToList();

            return Ok(new PaginatedResponseDto<EventDto>
            {
                Items = items,
                PageIndex = pageIndex,
                TotalPages = pageSize > 0 ? (int)Math.Ceiling(ordered.Count / (double)pageSize) : 1,
            });
        }

        /// <summary>
        /// Gets a paginated list of events for a user (created + attending).
        /// </summary>
        /// <param name="filter">The event filter.</param>
        /// <param name="userId">The user ID.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns a paginated list of user events.</response>
        [HttpPost("pageduserevents/{userId}")]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobReadScope)]
        [ProducesResponseType(typeof(PaginatedResponseDto<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetPagedUserEvents(
            [FromBody] EventFilter filter,
            Guid userId,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetPagedUserEvents User={UserId}", userId);

            var result1 = await eventManager.GetUserEventsAsync(filter, userId, cancellationToken);
            var result2 = await eventAttendeeManager
                .GetEventsUserIsAttendingAsync(filter, userId, cancellationToken);

            var ordered = result1.Union(result2, new EventComparer())
                .OrderByDescending(e => e.EventDate).ToList();

            var pageIndex = filter.PageIndex.GetValueOrDefault(1);
            var pageSize = filter.PageSize.GetValueOrDefault(ordered.Count);
            var items = ordered.Skip((pageIndex - 1) * pageSize).Take(pageSize).Select(e => e.ToV2Dto()).ToList();

            return Ok(new PaginatedResponseDto<EventDto>
            {
                Items = items,
                PageIndex = pageIndex,
                TotalPages = pageSize > 0 ? (int)Math.Ceiling(ordered.Count / (double)pageSize) : 1,
            });
        }

        /// <summary>
        /// Gets a list of all active events.
        /// </summary>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the active events.</response>
        [HttpGet("active")]
        [ProducesResponseType(typeof(IEnumerable<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetActiveEvents(CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetActiveEvents");

            Guid? userId = User.Identity?.IsAuthenticated == true ? UserId : (Guid?)null;
            var results = await eventManager.GetActiveEventsAsync(userId, cancellationToken);

            return Ok(results.Select(e => e.ToV2Dto()));
        }

        /// <summary>
        /// Gets a list of all completed events.
        /// </summary>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the completed events.</response>
        [HttpGet("completed")]
        [ProducesResponseType(typeof(IEnumerable<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetCompletedEvents(CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetCompletedEvents");

            var results = await eventManager.GetCompletedEventsAsync(cancellationToken);

            return Ok(results.Select(e => e.ToV2Dto()));
        }

        /// <summary>
        /// Gets a list of all events that are not canceled.
        /// </summary>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the not-canceled events.</response>
        [HttpGet("notcanceled")]
        [ProducesResponseType(typeof(IEnumerable<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetNotCanceledEvents(CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetNotCanceledEvents");

            Guid? userId = User.Identity?.IsAuthenticated == true ? UserId : (Guid?)null;
            var results = await eventManager.GetFilteredEventsAsync(new EventFilter(), userId, cancellationToken);

            return Ok(results.Select(e => e.ToV2Dto()));
        }

        /// <summary>
        /// Gets event summaries filtered by location.
        /// </summary>
        /// <param name="country">The country filter.</param>
        /// <param name="region">The region filter.</param>
        /// <param name="city">The city filter.</param>
        /// <param name="postalCode">The postal code filter.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the filtered event summaries.</response>
        [HttpGet("summaries")]
        [ProducesResponseType(typeof(IEnumerable<DisplayEventSummary>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetEventSummaries(
            [FromQuery] string country = "",
            [FromQuery] string region = "",
            [FromQuery] string city = "",
            [FromQuery] string postalCode = "",
            CancellationToken cancellationToken = default)
        {
            logger.LogInformation("V2 GetEventSummaries Country={Country}, Region={Region}, City={City}, PostalCode={PostalCode}",
                country, region, city, postalCode);

            var locationFilter = new LocationFilter
            {
                City = city,
                Region = region,
                Country = country,
                PostalCode = postalCode,
            };

            var eventSummaries = await eventSummaryManager.GetFilteredAsync(locationFilter, cancellationToken);

            return Ok(eventSummaries);
        }

        /// <summary>
        /// Adds a new event.
        /// </summary>
        /// <param name="eventDto">The event to add.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="201">Event created.</response>
        [HttpPost]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobWriteScope)]
        [ProducesResponseType(typeof(EventDto), StatusCodes.Status201Created)]
        public async Task<IActionResult> AddEvent(EventDto eventDto, CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 AddEvent Name={Name}", eventDto.Name);

            // TrashMob.eco is winding down — new event creation is closed.
            if (!allowNewEventCreation)
            {
                return Forbid();
            }

            // Minors cannot create events. Event creators are auto-assigned as event lead,
            // and event leads must be adults (see EventAttendeeManager.PromoteToLeadAsync).
            // Defence-in-depth against a UI regression that could expose the create button
            // to a minor account. Project 23 Phase 3 / Auth Phase 7.
            var creator = await userManager.GetAsync(UserId, cancellationToken);
            if (creator is { IsMinor: true })
            {
                return Forbid();
            }

            var mobEvent = eventDto.ToEntity();
            var newEvent = await eventManager.AddAsync(mobEvent, UserId, cancellationToken);
            return CreatedAtAction(nameof(GetEvent), new { id = newEvent.Id }, newEvent.ToV2Dto());
        }

        /// <summary>
        /// Creates a new solo private "Instant Event" at the given GPS location.
        /// Zero user input required beyond the coordinates — server auto-fills Name (with
        /// local timestamp), Description, EventDate (now), EventType (Cleanup), Visibility
        /// (Private), and Status (Active). Registers the caller as sole attendee + event lead.
        /// Skips the info@trashmob.eco new-event notification email.
        /// See Planning/Projects/Project_65_Instant_Events.md.
        /// </summary>
        /// <param name="request">The GPS coordinates at Start.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="201">Instant event created.</response>
        /// <response code="403">Minor accounts cannot create events (event leads must be adults).</response>
        [HttpPost("instant")]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobWriteScope)]
        [ProducesResponseType(typeof(EventDto), StatusCodes.Status201Created)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        public async Task<IActionResult> AddInstantEvent(InstantEventRequestDto request,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 AddInstantEvent User={UserId} Lat={Latitude} Lng={Longitude}",
                UserId, request.Latitude, request.Longitude);

            // TrashMob.eco is winding down — new event creation is closed.
            if (!allowNewEventCreation)
            {
                return Forbid();
            }

            // Mirrors AddEvent — minors cannot create events because event creators are
            // auto-assigned as event lead and event leads must be adults.
            var creator = await userManager.GetAsync(UserId, cancellationToken);
            if (creator is { IsMinor: true })
            {
                return Forbid();
            }

            var newEvent = await eventManager
                .AddInstantEventAsync(request.Latitude, request.Longitude, UserId, cancellationToken);

            return CreatedAtAction(nameof(GetEvent), new { id = newEvent.Id }, newEvent.ToV2Dto());
        }

        /// <summary>
        /// Returns the caller's Instant Events that appear to still be in progress — status
        /// Active, visibility Private, zero duration, started within the last 24 hours. Used
        /// by the mobile Dashboard to offer a resume path after a fresh install, cross-device
        /// switch, or cleared app data. Returns empty list when no such events exist.
        /// See Planning/Projects/Project_65_Instant_Events.md Phase 1 (Option B).
        /// </summary>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns candidate in-progress Instant Events, newest first.</response>
        [HttpGet("instant/in-progress")]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobReadScope)]
        [ProducesResponseType(typeof(IEnumerable<EventDto>), StatusCodes.Status200OK)]
        public async Task<IActionResult> GetInProgressInstantEvents(CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 GetInProgressInstantEvents User={UserId}", UserId);

            var events = await eventManager.GetInProgressInstantEventsAsync(UserId, cancellationToken);
            return Ok(events.Select(e => e.ToV2Dto()));
        }

        /// <summary>
        /// Marks an event as Complete and computes its actual duration from the elapsed time
        /// since EventDate. Used by the Instant Events "Stop" flow. Only event leads or admins
        /// can complete an event.
        /// </summary>
        /// <param name="id">The event to complete.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the completed event with computed duration.</response>
        /// <response code="403">User is not an event lead or admin for this event.</response>
        /// <response code="404">Event not found.</response>
        [HttpPut("{id}/complete")]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobWriteScope)]
        [ProducesResponseType(typeof(EventDto), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> CompleteEvent(Guid id, CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 CompleteEvent Event={EventId}", id);

            var mobEvent = await eventManager.GetAsync(id, cancellationToken);
            if (mobEvent == null)
            {
                return NotFound();
            }

            if (!await IsAuthorizedAsync(mobEvent, AuthorizationPolicyConstants.UserIsEventLeadOrIsAdmin))
            {
                return Forbid();
            }

            var completed = await eventManager.CompleteEventAsync(id, UserId, cancellationToken);
            return Ok(completed.ToV2Dto());
        }

        /// <summary>
        /// Updates an existing event. Only event leads can update.
        /// </summary>
        /// <param name="eventDto">The event to update.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="200">Returns the updated event.</response>
        /// <response code="403">User is not an event lead or admin.</response>
        /// <response code="404">Event not found.</response>
        [HttpPut]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobWriteScope)]
        [ProducesResponseType(typeof(EventDto), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> UpdateEvent(EventDto eventDto, CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 UpdateEvent Event={EventId}", eventDto.Id);

            var mobEvent = eventDto.ToEntity();

            if (!await IsAuthorizedAsync(mobEvent, AuthorizationPolicyConstants.UserIsEventLeadOrIsAdmin))
            {
                return Forbid();
            }

            try
            {
                var updatedEvent = await eventManager.UpdateAsync(mobEvent, UserId, cancellationToken);
                return Ok(updatedEvent.ToV2Dto());
            }
            catch (DbUpdateConcurrencyException)
            {
                var existing = await eventManager.GetAsync(mobEvent.Id, cancellationToken);
                if (existing is null)
                {
                    return NotFound();
                }

                throw;
            }
        }

        /// <summary>
        /// Deletes (cancels) an event. Only event leads or admins can delete.
        /// </summary>
        /// <param name="eventCancellationRequest">The cancellation request with event ID and reason.</param>
        /// <param name="cancellationToken">Cancellation token.</param>
        /// <response code="204">Event deleted.</response>
        /// <response code="403">User is not authorized.</response>
        [HttpDelete]
        [Authorize(Policy = AuthorizationPolicyConstants.ValidUser)]
        [RequiredScope(Constants.TrashMobWriteScope)]
        [ProducesResponseType(StatusCodes.Status204NoContent)]
        [ProducesResponseType(StatusCodes.Status403Forbidden)]
        public async Task<IActionResult> DeleteEvent(
            EventCancellationRequest eventCancellationRequest,
            CancellationToken cancellationToken)
        {
            logger.LogInformation("V2 DeleteEvent Event={EventId}", eventCancellationRequest.EventId);

            var mobEvent = await eventManager.GetAsync(eventCancellationRequest.EventId, cancellationToken);

            if (!await IsAuthorizedAsync(mobEvent, AuthorizationPolicyConstants.UserIsEventLeadOrIsAdmin))
            {
                return Forbid();
            }

            await eventManager.DeleteAsync(eventCancellationRequest.EventId,
                eventCancellationRequest.CancellationReason, UserId, cancellationToken);

            return NoContent();
        }

        private async Task<bool> IsAuthorizedAsync(object resource, string policy)
        {
            if (User.Identity?.IsAuthenticated != true)
            {
                return false;
            }

            var authResult = await authorizationService.AuthorizeAsync(User, resource, policy);
            return authResult.Succeeded;
        }
    }
}
