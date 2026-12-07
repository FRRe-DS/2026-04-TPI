package ar.edu.utn.frre.m3.adapter.web;

import ar.edu.utn.frre.m3.application.location.LocationSimulationService;
import ar.edu.utn.frre.m3.application.usecase.DriverWorkspaceService;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;

@Controller
public class LocationWebController {
    private final DriverWorkspaceService workspace;
    private final LocationSimulationService locations;

    public LocationWebController(DriverWorkspaceService workspace, LocationSimulationService locations) {
        this.workspace = workspace;
        this.locations = locations;
    }

    @GetMapping("/ui/location")
    public String location(Model model) {
        var driver = workspace.current();
        model.addAttribute("driver", driver);
        model.addAttribute("intent", workspace.availability(driver.getId()));
        model.addAttribute("location", locations.currentLocation(driver.getId()));
        model.addAttribute("page", "location");
        model.addAttribute("title", "Ubicación en tiempo real");
        return "workspace";
    }
}
